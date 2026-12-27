// The above-5% parse run over the PDFs IDX published its holders-above-5% list
// in before its xlsx reports: which it reads, which file stands for a day,
// and what its parse coverage and moves show of them.
import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer } from "effect"

import { dailyHolders } from "@/lib/daily-holders"
import { attachmentKey, DisclosureKey } from "@/server/disclosures/key"
import { above5ParseRuns } from "@/server/shareholding/above-5-parse"

import {
  type List,
  type ListHolder,
  listPdf,
} from "../holdings/above-5-pdf-of.ts"
import { archiveDbOf } from "../archive/runs.ts"
import { readAlone } from "../archive/read-alone.ts"
import {
  archiveAndParse,
  heldOn,
  pageOf,
  parse,
  publishList,
  type World,
  world,
} from "./above-5-world.ts"

const count = (shares: number) => shares.toLocaleString("en-US")

// One holder's block of one account, from `before` shares to `now` of
// 100,000,000 listed.
const holder = (name: string, before: number, now: number): ListHolder => ({
  stock: "DDDD",
  name,
  previous: [count(before), (before / 1_000_000).toFixed(2)],
  now: [count(now), (now / 1_000_000).toFixed(2)],
  accounts: [
    {
      custodian: "PT SEKURITAS SATU",
      name,
      shares: [count(before), count(now), count(now - before)],
    },
  ],
})

const list = (
  date: string,
  previousDay: string,
  shares: number,
  more: Partial<List> = {}
) =>
  listPdf({
    date,
    previousDay,
    holders: [holder("BUDI CONTOH", shares, shares)],
    ...more,
  })

const THURSDAY = "20250314090000-S-1/KSEI"
const FRIDAY = "20250317090000-S-2/KSEI"

// Thursday 13 and Friday 14 March 2025, each published the next trading day.
const twoDays = Effect.fnUntraced(function* (w: World) {
  yield* publishList(
    w,
    THURSDAY,
    yield* list("2025-03-13", "2025-03-12", 30_000_000)
  )
  yield* publishList(
    w,
    FRIDAY,
    yield* list("2025-03-14", "2025-03-13", 31_000_000)
  )
})

const sharesOn = (w: World, date: string) =>
  Effect.map(heldOn(w, date, "DDDD"), (holders) =>
    holders.map(({ scripless }) => scripless)
  )

const coverage = ({ bucket, holdings }: World) =>
  Effect.map(
    readAlone(above5ParseRuns.parseCoverageCells).pipe(
      Effect.provide(
        Layer.mergeAll(bucket.layer, holdings.layer, archiveDbOf(bucket).layer)
      )
    ),
    (cells) => cells.map(({ date, state }) => [date, state])
  )

describe("an above-5% parse run over the list's PDFs", () => {
  it.effect(
    "parses each day a PDF's title names, beside the xlsx reports",
    () =>
      Effect.gen(function* () {
        const w = world()
        yield* twoDays(w)
        assert.deepInclude(yield* archiveAndParse(w, "cron-2026-11-25"), {
          outcome: "complete",
          monthsParsed: 8,
          parseFailures: [],
        })
        assert.deepStrictEqual(yield* sharesOn(w, "2025-03-13"), [30_000_000])
        assert.deepStrictEqual(yield* sharesOn(w, "2025-03-14"), [31_000_000])
        assert.isNotEmpty(yield* heldOn(w, "2026-11-20", "BIKE"))
      })
  )

  it.effect("reads no file twice, and a new one when it is stored", () =>
    Effect.gen(function* () {
      const w = world()
      yield* twoDays(w)
      yield* parse(w, "cron-2026-11-25")
      w.disclosures.gets.length = 0
      assert.deepInclude(yield* parse(w, "cron-2026-11-26"), {
        outcome: "complete",
        monthsParsed: 0,
      })
      assert.isEmpty(w.disclosures.gets)
      yield* publishList(
        w,
        "20250318090000-S-3/KSEI",
        yield* list("2025-03-17", "2025-03-14", 32_000_000)
      )
      assert.deepInclude(yield* parse(w, "cron-2026-11-27"), {
        monthsParsed: 1,
      })
      assert.deepStrictEqual(yield* sharesOn(w, "2025-03-17"), [32_000_000])
    })
  )

  it.effect("takes the last published of a day's files", () =>
    Effect.gen(function* () {
      const w = world()
      yield* twoDays(w)
      yield* parse(w, "cron-2026-11-25")
      yield* publishList(
        w,
        "20250319090000-S-9/KSEI",
        yield* list("2025-03-13", "2025-03-12", 33_000_000),
        "Pemegang Saham di atas 5% (KSEI) - Koreksi"
      )
      assert.deepInclude(yield* parse(w, "cron-2026-11-26"), {
        monthsParsed: 1,
      })
      assert.deepStrictEqual(yield* sharesOn(w, "2025-03-13"), [33_000_000])
    })
  )

  it.effect("takes a revision's file in place of the one it replaced", () =>
    Effect.gen(function* () {
      const w = world()
      yield* twoDays(w)
      yield* parse(w, "cron-2026-11-25")
      // The revision lists another file, whose path sorts before.
      const key = DisclosureKey.make(FRIDAY)
      const [old, path] = [`/${FRIDAY}/lampiran.pdf`, `/${FRIDAY}/baru.pdf`]
      w.disclosures.objects.set(yield* attachmentKey(key, path), {
        body: "",
        bytes: yield* list("2025-03-14", "2025-03-13", 35_000_000),
        contentType: "application/pdf",
        customMetadata: {},
      })
      const { database } = archiveDbOf(w.bucket)
      database
        .prepare(
          "UPDATE disclosure_attachment SET path = ? WHERE disclosure_key = ? AND path = ?"
        )
        .run(path, FRIDAY, old)
      assert.deepInclude(yield* parse(w, "cron-2026-11-26"), {
        monthsParsed: 1,
      })
      assert.deepStrictEqual(yield* sharesOn(w, "2025-03-14"), [35_000_000])
    })
  )

  it.effect("takes a day's xlsx report over its PDF", () =>
    Effect.gen(function* () {
      const w = world()
      yield* publishList(
        w,
        "20261123090000-S-1/KSEI",
        yield* list("2026-11-20", "2026-11-19", 30_000_000)
      )
      assert.deepInclude(yield* archiveAndParse(w, "cron-2026-11-25"), {
        monthsParsed: 6,
      })
      assert.isEmpty(yield* sharesOn(w, "2026-11-20"))
      assert.isNotEmpty(yield* heldOn(w, "2026-11-20", "BIKE"))
    })
  )

  it.effect("reads no other disclosure, nor the list's letter", () =>
    Effect.gen(function* () {
      const w = world()
      yield* publishList(
        w,
        THURSDAY,
        yield* list("2025-03-13", "2025-03-12", 30_000_000),
        "Laporan Perubahan Kepemilikan Saham diatas 5%"
      )
      assert.deepInclude(yield* parse(w, "cron-2026-11-25"), {
        monthsParsed: 0,
      })
      assert.isEmpty(w.disclosures.gets)
      yield* publishList(
        w,
        FRIDAY,
        yield* list("2025-03-14", "2025-03-13", 31_000_000)
      )
      yield* parse(w, "cron-2026-11-26")
      assert.isFalse(w.disclosures.gets.some((key) => key.includes("surat")))
    })
  )

  it.effect(
    "fails an unreadable list's day alone, and says why in its coverage",
    () =>
      Effect.gen(function* () {
        const w = world()
        yield* twoDays(w)
        yield* publishList(
          w,
          "20250318090000-S-3/KSEI",
          yield* list("2025-03-17", "2025-03-14", 32_000_000, { borders: 21 })
        )
        const result = yield* parse(w, "cron-2026-11-25")
        assert.deepInclude(result, {
          outcome: "partial",
          monthsParsed: 2,
          parseFailures: [
            {
              date: "2025-03-17",
              message: "Page 2's table has 21 column borders, not 19",
            },
          ],
        })
        assert.deepStrictEqual(yield* coverage(w), [
          ["2025-03-13", "parsed"],
          ["2025-03-14", "parsed"],
          ["2025-03-17", "failed"],
        ])
      })
  )

  it.effect("reports a file with no day once, by its disclosure", () =>
    Effect.gen(function* () {
      const w = world()
      yield* twoDays(w)
      // Published on a day another list is of.
      yield* publishList(w, "20250314100000-S-3/KSEI", new Uint8Array(10))
      assert.deepInclude(yield* parse(w, "cron-2026-11-25"), {
        outcome: "partial",
        monthsParsed: 2,
        parseFailures: [
          {
            date: "20250314100000-S-3/KSEI",
            message: "The list names no trading day: The file isn't a PDF",
          },
        ],
      })
      assert.deepStrictEqual(yield* coverage(w), [
        ["2025-03-13", "parsed"],
        ["2025-03-14", "parsed"],
      ])
      assert.deepInclude(yield* parse(w, "cron-2026-11-26"), {
        outcome: "complete",
        parseFailures: [],
      })
    })
  )

  it.effect("looks again for a file its bucket doesn't hold", () =>
    Effect.gen(function* () {
      const w = world()
      yield* twoDays(w)
      yield* publishList(w, "20250318090000-S-3/KSEI", undefined)
      for (const id of ["cron-2026-11-25", "cron-2026-11-26"])
        assert.deepInclude(yield* parse(w, id), {
          outcome: "partial",
          parseFailures: [
            {
              date: "20250318090000-S-3/KSEI",
              message:
                "The list names no trading day: the disclosure archive has no such file",
            },
          ],
        })
      assert.deepStrictEqual(yield* sharesOn(w, "2025-03-14"), [31_000_000])
    })
  )

  it.effect(
    "goes on in the next run where a step that dates files failed",
    () =>
      Effect.gen(function* () {
        const w = world()
        yield* twoDays(w)
        w.disclosures.failGet = () => true
        const failed = yield* parse(w, "cron-2026-11-25")
        assert.deepInclude(failed, { outcome: "partial", monthsParsed: 0 })
        assert.lengthOf(failed.parseFailures, 1)
        assert.include(failed.parseFailures[0], { date: THURSDAY })
        w.disclosures.failGet = undefined
        assert.deepInclude(yield* parse(w, "cron-2026-11-26"), {
          outcome: "complete",
          monthsParsed: 2,
        })
      })
  )

  it.effect("compares the day after a missing one with the last day held", () =>
    Effect.gen(function* () {
      const w = world()
      yield* twoDays(w)
      // Monday 17 March is missing.
      yield* publishList(
        w,
        "20250319090000-S-4/KSEI",
        yield* list("2025-03-18", "2025-03-17", 0, {
          holders: [holder("BUDI CONTOH", 33_000_000, 34_000_000)],
        })
      )
      yield* parse(w, "cron-2026-11-25")
      const day = yield* dailyHolders(
        (yield* pageOf(w, "DDDD")).dailyHolders,
        "2025-03-18"
      )
      assert.deepInclude(day?.listed[0], { move: "up", shareChange: 3_000_000 })
      assert.deepInclude(
        w.holdings.database
          .prepare(
            "SELECT move, share_change FROM above_5_move WHERE data_date = '2025-03-18'"
          )
          .get(),
        { move: "up", share_change: 3_000_000 }
      )
    })
  )
})
