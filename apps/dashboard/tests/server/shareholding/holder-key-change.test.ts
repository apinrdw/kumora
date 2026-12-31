// A holder followed through parse runs across a change of its holder key: a
// name that gains a title, and one stored under the key of an earlier
// parser version, parsed again.
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Layer } from "effect"

import { HolderKey, Month } from "@/domain/holdings"
import { dailyHolders } from "@/lib/daily-holders"
import { everyMonth } from "@/lib/every-month"
import { investorTidesView } from "@/lib/investor-tides"
import { majorHolders } from "@/lib/major-holders"
import {
  deriveMoveMonth,
  staleMoveMonths,
} from "@/server/holdings/above-1-moves"
import { holderKey } from "@/server/holdings/holder-key"
import { investorHarborRead } from "@/server/holdings/investor-harbor"
import { investorTidesRead } from "@/server/holdings/investor-tides"
import { above1ParseRuns } from "@/server/shareholding/above-1-parse"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import { withString } from "../holdings/workbook.ts"
import {
  archive,
  archiveAndParse,
  pageOf,
  runParse,
  type World,
  world,
} from "./above-5-world.ts"
import {
  type Above1Fixture,
  above1Fixture,
  above1Item,
  type Above5Fixture,
  above5Fixture,
  above5Item,
  idxIdUrl,
} from "./fake-idx.ts"

const parseAbove1 = runParse(above1ParseRuns)

// IDX's file at `prospectus` with the name `from` published as `to`.
const publish = Effect.fnUntraced(function* (
  { idx }: World,
  prospectus: string,
  bytes: Uint8Array<ArrayBuffer>,
  from: string,
  to: string
) {
  idx.files.set(idxIdUrl(prospectus), {
    body: yield* withString(bytes, from, to),
    etag: `"${to}"`,
    lastModified: "Wed, 25 Nov 2026 09:00:00 GMT",
  })
})

const publishAbove1 = (
  w: World,
  month: Above1Fixture,
  from: string,
  to: string
) => publish(w, above1Item(month).Prospectus, above1Fixture(month), from, to)

const publishAbove5 = (
  w: World,
  day: Above5Fixture,
  from: string,
  to: string
) => publish(w, above5Item(day).Prospectus, above5Fixture(day), from, to)

const TITLED = "DR T PERMADI RACHMAT"
const OLD_KEY = "DR PERMADI RACHMAT T"

// AADI's `IR. T. PERMADI RACHMAT`, published with a DR from Sep.
const titled = Effect.gen(function* () {
  const w = world({ withAbove1: true })
  yield* publishAbove1(w, "2026-09-30", "T PERMADI RACHMAT", TITLED)
  yield* publishAbove1(w, "2026-10-30", "T PERMADI RACHMAT", TITLED)
  yield* archive(w, "cron-2026-11-25T13")
  yield* parseAbove1(w, "cron-2026-11-25")
  return w
})

// Those months as parser version 1 stored them: its key kept the DR.
const storedByVersion1 = Effect.gen(function* () {
  const w = yield* titled
  w.holdings.database
    .prepare(
      "UPDATE above_1_holding SET holder_key = ? WHERE investor_name = ?"
    )
    .run(OLD_KEY, TITLED)
  w.holdings.database
    .prepare("UPDATE above_1_month SET parser_version = 1")
    .run()
  yield* Effect.gen(function* () {
    for (const month of yield* staleMoveMonths()) yield* deriveMoveMonth(month)
  }).pipe(
    Effect.provide(Layer.merge(w.holdings.layer, memoryArchiveDb().layer))
  )
  return w
})

// Permadi Rachmat's lines of a month on Investor Tides.
const movesOf = Effect.fnUntraced(function* (
  { holdings }: World,
  month: string
) {
  const moves = yield* investorTidesView(
    yield* investorTidesRead({
      kind: "monthly",
      month: Month.make(month),
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          holdings.layer,
          memoryBrokerTotalsDb().layer,
          memoryArchiveDb().layer
        )
      )
    )
  )
  assert.isDefined(moves)
  return moves.lines
    .filter(({ name }) => name.includes("PERMADI"))
    .map(({ name, move }) => [name, move])
})

// Permadi Rachmat on Investor Harbor, focused by `key`.
const mapOf = Effect.fnUntraced(function* ({ holdings }: World, key: string) {
  const { links, offList } = yield* investorHarborRead(
    {
      focus: { kind: "holder", key: HolderKey.make(key) },
    },
    WibDate.make("2026-11-20")
  ).pipe(
    Effect.provide(
      Layer.mergeAll(
        holdings.layer,
        memoryBrokerTotalsDb().layer,
        memoryArchiveDb().layer
      )
    )
  )
  return {
    links: links
      .filter(({ holder }) => holder === key)
      .map(({ code, name }) => [code, name]),
    offList: offList.map(({ code, since }) => [code, since]),
  }
})

describe("a holder whose key a parser version changes", () => {
  it.effect("is two holders as the version before stored it", () =>
    Effect.gen(function* () {
      const w = yield* storedByVersion1
      assert.sameDeepMembers(yield* movesOf(w, "2026-09"), [
        [TITLED, "new"],
        ["IR. T. PERMADI RACHMAT", "off list"],
      ])
    })
  )

  it.effect("is one holder once its months are parsed again", () =>
    Effect.gen(function* () {
      const w = yield* storedByVersion1
      assert.deepInclude(yield* parseAbove1(w, "cron-2026-11-26"), {
        outcome: "complete",
        monthsParsed: 5,
      })
      // Investor Tides: neither arrived nor left.
      for (const month of ["2026-09", "2026-10"])
        assert.notIncludeMembers(
          (yield* movesOf(w, month)).map(([, move]) => move),
          ["new", "off list"]
        )
      // The stock page: one row of every month, and no earlier holder.
      const { majorHolders: months } = yield* pageOf(w, "AADI")
      const shown = yield* majorHolders(months, "2026-10")
      assert.isDefined(shown)
      assert.notInclude(
        [...shown.offList, ...shown.history].map(({ name }) => name),
        "IR. T. PERMADI RACHMAT"
      )
      assert.lengthOf(
        (yield* everyMonth(months, "2026-10-30")).rows.filter(({ name }) =>
          name.includes("PERMADI")
        ),
        1
      )
    })
  )

  it.effect("is on Investor Harbor under its new key alone", () =>
    Effect.gen(function* () {
      const w = yield* storedByVersion1
      // Any above-5% day draws the month's band.
      yield* archiveAndParse(w, "cron-2026-11-26")
      yield* parseAbove1(w, "cron-2026-11-26")
      assert.deepStrictEqual(yield* mapOf(w, yield* holderKey(TITLED)), {
        links: [["AADI", TITLED]],
        offList: [],
      })
      // A link saved under the old key finds no holder.
      assert.deepStrictEqual(yield* mapOf(w, OLD_KEY), {
        links: [],
        offList: [],
      })
    })
  )
})

// A stock's Daily holders on `day`.
const daily = Effect.fnUntraced(function* (
  w: World,
  code: string,
  day: string
) {
  const shown = yield* dailyHolders(
    (yield* pageOf(w, StockCode.make(code))).dailyHolders,
    day
  )
  assert.isDefined(shown)
  return shown
})

describe("an above-5% holder that gains a title", () => {
  it.effect("is the earlier holder returning, under its title", () =>
    Effect.gen(function* () {
      const w = world()
      const name = "PT SAMUEL TUMBUH BERSAMA"
      const withTitle = "Dato' DR. SAMUEL TUMBUH BERSAMA*"
      yield* publishAbove5(w, "2026-06-25", name, withTitle)
      yield* archiveAndParse(w, "cron-2026-11-25")
      const left = (yield* daily(w, "NSSS", "2026-06-12")).offList.find(
        (line) => line.name === name
      )
      const back = yield* daily(w, "NSSS", "2026-06-25")
      const returned = back.listed.find((line) => line.name === withTitle)
      assert.isDefined(returned)
      assert.strictEqual(returned.holder, left?.holder)
      assert.deepStrictEqual(returned.trend, [null, "out", null, "in"])
      assert.notInclude(
        back.history.map((line) => line.name),
        name
      )
    })
  )

  it.effect("stays one holder, not renamed, Off list or New", () =>
    Effect.gen(function* () {
      const w = world()
      const withTitle = "DR. PT Shima Global Kapital"
      yield* publishAbove5(
        w,
        "2026-11-20",
        "PT Shima Global Kapital",
        withTitle
      )
      yield* archiveAndParse(w, "cron-2026-11-25")
      const enrg = yield* daily(w, "ENRG", "2026-11-20")
      const shima = enrg.listed.find((line) => line.name === withTitle)
      assert.deepInclude(shima, { renamedFrom: undefined, move: "unchanged" })
      assert.isEmpty(enrg.offList)
    })
  )

  it.effect("keeps a rename onto its titled name", () =>
    Effect.gen(function* () {
      const w = world()
      const withTitle = "DR. MAYBANK SEKURITAS INDONESIA"
      yield* publishAbove5(
        w,
        "2026-11-20",
        "MAYBANK SEKURITAS INDONESIA",
        withTitle
      )
      yield* archiveAndParse(w, "cron-2026-11-25")
      const enrg = yield* daily(w, "ENRG", "2026-11-20")
      assert.deepInclude(
        enrg.listed.find((line) => line.name === withTitle),
        {
          renamedFrom: "PT MAYBANK SEKURITAS INDONESIA - REGISTRAR",
          move: "up",
        }
      )
      assert.isEmpty(enrg.offList)
    })
  )
})
