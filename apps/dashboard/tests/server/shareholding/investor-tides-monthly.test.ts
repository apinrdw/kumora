// The Investor Tides page's Monthly read, after a real archive run stored the
// trimmed above-1% fixtures (Feb, Apr, Aug, Sep and Oct 2026) and a real
// above-1% parse run parsed them, through the Investor Tides view model.
import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer } from "effect"

import {
  type InvestorTides,
  investorTidesView,
  type MoveLine,
} from "@/lib/investor-tides"
import { majorHolders, monthMoves, monthTrend } from "@/lib/major-holders"
import { Month } from "@/domain/holdings"
import { staleMoveMonths } from "@/server/holdings/above-1-moves"
import { investorTidesRead } from "@/server/holdings/investor-tides"
import { above1ParseRuns } from "@/server/shareholding/above-1-parse"

import {
  archive,
  pageOf,
  republishAbove1,
  runParse,
  type World,
  world,
} from "./above-5-world.ts"
import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import { above1Item } from "./fake-idx.ts"

const MONTHS = [
  "2026-02-27",
  "2026-04-30",
  "2026-08-31",
  "2026-09-30",
  "2026-10-30",
]
const STOCKS = ["AADI", "BSDE", "FLMC", "RALS", "TLKM", "TRUE"]

const parseAbove1 = runParse(above1ParseRuns)

const parsed = Effect.gen(function* () {
  const w = world({ withAbove1: true })
  yield* archive(w, "cron-2026-11-25T13")
  yield* parseAbove1(w, "cron-2026-11-25")
  return w
})

const readOf = (w: World, month?: string) =>
  investorTidesRead({
    kind: "monthly",
    month: month === undefined ? undefined : Month.make(month),
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        w.holdings.layer,
        memoryBrokerTotalsDb().layer,
        memoryArchiveDb().layer
      )
    )
  )

const movesOf = Effect.fnUntraced(function* (w: World, month?: string) {
  const moves = yield* investorTidesView(yield* readOf(w, month))
  assert.isDefined(moves)
  return moves
})

// `month`'s lines are, stock by stock, the stock's Major holders chips
// that moved.
const assertMajorHolders = Effect.fnUntraced(function* (
  w: World,
  month: string
) {
  const moves = yield* movesOf(w, month.slice(0, 7))
  assert.strictEqual(moves.period, month)
  for (const code of STOCKS) {
    const months = (yield* pageOf(w, code)).majorHolders
    const held = yield* majorHolders(months, month.slice(0, 7))
    const every = yield* monthMoves(months)
    const index = months.findIndex(({ dataDate }) => dataDate === month)
    const moved =
      held?.dataDate === month
        ? [...held.listed, ...held.offList].filter(
            ({ change }) => change !== undefined && change !== "unchanged"
          )
        : []
    const expected = (yield* Effect.forEach(moved, (line) =>
      Effect.map(monthTrend(every, index, line.holder), (trend) =>
        JSON.stringify([
          line.holder,
          line.name,
          line.change,
          // Lots: a New holder's whole holding in, an Off-list one's
          // last out.
          line.change === "new"
            ? line.total
            : line.change === "off list"
              ? -line.total
              : line.shareChange,
          line.percentageChange,
          trend,
        ])
      )
    )).sort()
    const shown = moves.lines
      .filter((line) => line.code === code)
      .map((line) =>
        JSON.stringify([
          line.holder,
          line.name,
          line.move,
          line.shareChange,
          line.percentageChange,
          line.trend,
        ])
      )
      .sort()
    assert.deepStrictEqual(shown, expected, `${code} ${month}`)
  }
})

const DANANTARA = "PERUSAHAAN PERSEROAN (PERSERO) PT DANANTARA ASSET MANAGEMENT"

describe("Investor Tides, Monthly", () => {
  it.effect("opens on the newest parsed month, against the month before", () =>
    Effect.gen(function* () {
      const moves = yield* movesOf(yield* parsed)
      assert.strictEqual(moves.kind, "monthly")
      assert.strictEqual(moves.period, "2026-10-30")
      assert.strictEqual(moves.against, "2026-09-30")
      const stakes = moves.lines.map(({ stake }) => stake.now ?? stake.before)
      // By stock code, then most % first.
      assert.deepStrictEqual(
        moves.lines.map(({ code }) => code),
        moves.lines.map(({ code }) => code).sort()
      )
      for (const [i, line] of moves.lines.entries())
        if (moves.lines[i - 1]?.code === line.code)
          assert.isAtMost(stakes[i] ?? 0, stakes[i - 1] ?? 0)
      // No Through on a month.
      assert.isTrue(moves.lines.every(({ through }) => through.length === 0))
    })
  )

  it.effect(
    "lists, for every month, each stock's Major holders chips that moved",
    () =>
      Effect.gen(function* () {
        const w = yield* parsed
        for (const month of MONTHS.slice(1)) yield* assertMajorHolders(w, month)
      })
  )

  it.effect("shows TLKM's Danantara leaving in April and back in August", () =>
    Effect.gen(function* () {
      const w = yield* parsed
      const danantara = (moves: InvestorTides) =>
        moves.lines.find(
          ({ code, name }) => code === "TLKM" && name === DANANTARA
        )
      const april = danantara(yield* movesOf(w, "2026-04"))
      assert.strictEqual(april?.move, "off list")
      assert.isDefined(april?.stake.before)
      assert.isUndefined(april?.stake.now)
      assert.isBelow(april?.shareChange ?? 0, 0)
      const august = danantara(yield* movesOf(w, "2026-08"))
      assert.strictEqual(august?.move, "new")
      assert.isUndefined(august?.stake.before)
      assert.isAbove(august?.shareChange ?? 0, 0)
      assert.deepStrictEqual(august?.trend, [null, "out", "in"])
    })
  )

  it.effect("counts, in the filters and the strip, what its rows show", () =>
    Effect.gen(function* () {
      const w = yield* parsed
      const views: Array<InvestorTides> = []
      for (const month of MONTHS)
        views.push(yield* movesOf(w, month.slice(0, 7)))
      for (const moves of views) {
        assert.deepStrictEqual(
          moves.strip.map(({ period }) => period),
          MONTHS.slice(1)
        )
        for (const { period, counts } of moves.strip)
          assert.deepStrictEqual(
            counts,
            views.find((each) => each.period === period)?.counts,
            period
          )
      }
      const counted = (moves: InvestorTides, move: MoveLine["move"]) =>
        moves.lines.filter((line) => line.move === move).length
      for (const moves of views)
        assert.deepStrictEqual(moves.counts, {
          new: counted(moves, "new"),
          up: counted(moves, "up"),
          down: counted(moves, "down"),
          transfer: counted(moves, "transfer"),
          offList: counted(moves, "off list"),
        })
    })
  )

  it.effect("has no moves on the first parsed month", () =>
    Effect.gen(function* () {
      const moves = yield* movesOf(yield* parsed, "2026-02")
      assert.strictEqual(moves.period, "2026-02-27")
      assert.isUndefined(moves.against)
      assert.deepStrictEqual(moves.lines, [])
    })
  )

  it.effect("opens the newest month for a month not parsed", () =>
    Effect.gen(function* () {
      const moves = yield* movesOf(yield* parsed, "2026-03")
      assert.strictEqual(moves.period, "2026-10-30")
    })
  )

  it.effect("has nothing to show before a month is parsed", () =>
    Effect.gen(function* () {
      const read = yield* readOf(world())
      assert.deepStrictEqual(read.periods, [])
      assert.isUndefined(yield* investorTidesView(read))
    })
  )
})

describe("Investor Tides, Monthly, as the above-1% parse run derives them", () => {
  it.effect("derives each parsed month once", () =>
    Effect.gen(function* () {
      const w = yield* parsed
      const stale = staleMoveMonths().pipe(
        Effect.provide(Layer.merge(w.holdings.layer, memoryArchiveDb().layer))
      )
      assert.deepStrictEqual(yield* stale, [])
      w.holdings.statements.length = 0
      const again = yield* parseAbove1(w, "cron-2026-11-26")
      assert.deepInclude(again, {
        outcome: "complete",
        monthsParsed: 0,
        parseFailures: [],
      })
      // Nothing new was parsed, so no month's lines were replaced.
      assert.isFalse(
        w.holdings.statements.some(({ sql }) =>
          sql.includes("INTO above_1_move_month")
        )
      )
    })
  )

  it.effect("derives a month parsed late, and again every month after it", () =>
    Effect.gen(function* () {
      const w = world({ withAbove1: true })
      const late = above1Item("2026-04-30")
      const listing = w.idx.listing
      w.idx.listing = listing.filter((item) => item !== late)
      yield* archive(w, "cron-2026-11-25T13")
      yield* parseAbove1(w, "cron-2026-11-25")
      const before = yield* movesOf(w, "2026-08")
      assert.strictEqual(before.against, "2026-02-27")

      w.idx.listing = listing
      yield* archive(w, "cron-2026-11-26T13")
      const result = yield* parseAbove1(w, "cron-2026-11-26")
      assert.deepInclude(result, { outcome: "complete", monthsParsed: 1 })
      const after = yield* movesOf(w, "2026-08")
      assert.strictEqual(after.against, "2026-04-30")
      assert.deepStrictEqual(
        after.lines
          .filter(({ code, name }) => code === "TLKM" && name === DANANTARA)
          .map(({ move, trend }) => [move, trend]),
        [["new", [null, "out", "in"]]]
      )
      for (const month of MONTHS.slice(1)) yield* assertMajorHolders(w, month)
    })
  )

  it.effect("derives a month parsed again from its new version", () =>
    Effect.gen(function* () {
      const w = yield* parsed
      const before = yield* movesOf(w, "2026-10")
      republishAbove1(w, "2026-10-30", "split")
      yield* archive(w, "cron-2026-11-26T13")
      yield* parseAbove1(w, "cron-2026-11-26")
      assert.notDeepEqual(yield* movesOf(w, "2026-10"), before)
      yield* assertMajorHolders(w, "2026-10-30")
    })
  )

  it.effect("keeps a month's lines when its new version fails to parse", () =>
    Effect.gen(function* () {
      const w = yield* parsed
      const before = yield* movesOf(w, "2026-10")
      republishAbove1(w, "2026-10-30", "unknown-header")
      yield* archive(w, "cron-2026-11-26T13")
      const result = yield* parseAbove1(w, "cron-2026-11-26")
      assert.deepInclude(result, { outcome: "partial", monthsParsed: 0 })
      assert.deepStrictEqual(yield* movesOf(w, "2026-10"), before)
      yield* assertMajorHolders(w, "2026-10-30")
    })
  )

  it.effect(
    "keeps a month's lines when deriving it fails, and derives it on the next run",
    () =>
      Effect.gen(function* () {
        const w = yield* parsed
        const before = yield* movesOf(w, "2026-10")
        republishAbove1(w, "2026-10-30", "split")
        yield* archive(w, "cron-2026-11-26T13")
        w.holdings.failBatch = (sql) =>
          sql.some((statement) =>
            statement.includes("INSERT INTO above_1_move")
          )
        const failed = yield* parseAbove1(w, "cron-2026-11-26")
        assert.deepInclude(failed, { outcome: "partial", monthsParsed: 1 })
        assert.deepStrictEqual(
          failed.parseFailures.map(({ date, message }) => [
            date,
            message.startsWith("Holder moves: "),
          ]),
          [["2026-10-30", true]]
        )
        // Its lines are the version before's, whole.
        assert.deepStrictEqual(yield* movesOf(w, "2026-10"), before)

        w.holdings.failBatch = undefined
        const retried = yield* parseAbove1(w, "cron-2026-11-27")
        assert.deepInclude(retried, {
          outcome: "complete",
          monthsParsed: 0,
          parseFailures: [],
        })
        yield* assertMajorHolders(w, "2026-10-30")
      })
  )
})
