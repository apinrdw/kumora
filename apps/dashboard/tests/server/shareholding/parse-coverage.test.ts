// The shareholding parse runs' parse coverage: each archived month (or, for
// the Above-5% parse run, trading day) of the kind's reports and its state,
// from the shareholding archive, the kind's parsed holdings and the kind's
// last finished parse run.
import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"

import { RunId } from "@/server/archive/run"
import { CLASSIFICATION_TABLES } from "@/server/holdings/classification"
import { INVESTOR_TYPE_TABLES } from "@/server/holdings/investor-type"
import type { MonthTables } from "@/server/holdings/months-to-parse"
import { disclosureBucketOf } from "@/server/shareholding/above-5-disclosures"
import { above5ParseRuns } from "@/server/shareholding/above-5-parse"
import { archiveRun } from "@/server/shareholding/archive-run"
import { classificationParseRuns } from "@/server/shareholding/classification-parse"
import {
  expectedByDay,
  expectedByMonth,
} from "@/server/shareholding/expected-reports"
import { investorTypeParseRuns } from "@/server/shareholding/investor-type-parse"

import {
  above5Fixture,
  above5Item,
  above5Items,
  classificationFixture,
  classificationItem,
  type ClassificationFixture,
  type FakeIdx,
  fakeIdx,
  idxIdUrl,
  investorTypeFixture,
  investorTypeItem,
  investorTypeItems,
  listedSharesItems,
  type ListingItem,
} from "./fake-idx.ts"
import { localSteps } from "../archive/local-steps.ts"
import type { MemoryArchiveDb } from "../archive/memory-archive-db.ts"
import { type MemoryBucket, memoryBucket } from "../archive/memory-bucket.ts"
import { archiveDbOf, parseTriggerOf } from "../archive/runs.ts"
import {
  type MemoryHoldingsDb,
  memoryHoldingsDb,
  rejectMonth,
} from "../holdings/memory-holdings-db.ts"
import { readAlone } from "../archive/read-alone.ts"

interface World {
  readonly idx: FakeIdx
  readonly bucket: MemoryBucket
  readonly holdings: MemoryHoldingsDb
  readonly index: MemoryArchiveDb
}

const CLASSIFICATION_DATES: ReadonlyArray<ClassificationFixture> = [
  "2026-03-31",
  "2026-05-29",
  "2026-09-30",
  "2026-10-30",
]

// IDX listing every classification and investor-type fixture's report.
const world = (): World => {
  const bucket = memoryBucket()
  return {
    idx: fakeIdx([
      ...CLASSIFICATION_DATES.map(classificationItem),
      ...investorTypeItems(),
    ]),
    bucket,
    holdings: memoryHoldingsDb(),
    // One ArchiveDb holds both the report index and the runs.
    index: archiveDbOf(bucket),
  }
}

// Each run an hour after the last, so a version archived later is fetched
// later.
const archive = ({ idx, bucket, index }: World, id: string) =>
  TestClock.adjust("1 hour").pipe(
    Effect.andThen(
      archiveRun(
        localSteps(Layer.mergeAll(idx.layer, bucket.layer, index.layer)),
        {
          id: RunId.make(id),
          trigger: "cron",
          startedAt: new Date("2026-11-14T13:00:00Z"),
        }
      )
    )
  )

// IDX replaces a listed report in place with other bytes.
const republish = (
  { idx }: World,
  item: ListingItem,
  body: Uint8Array<ArrayBuffer>
) =>
  idx.files.set(idxIdUrl(item.Prospectus), {
    body,
    etag: `"etag-${idx.files.size}:${body.length}"`,
    lastModified: "Sat, 14 Nov 2026 09:00:00 GMT",
  })

// What differs between the two kinds; every date is one of its fixtures'.
interface Kind {
  readonly name: string
  // reports/<kind>/, as keys.ts lays out.
  readonly prefix: string
  readonly runs: typeof classificationParseRuns | typeof investorTypeParseRuns
  readonly tables: MonthTables
  readonly dates: ReadonlyArray<string>
  // Its October report republished: a valid newer version, or a broken one.
  readonly newerOctober: (w: World) => void
  readonly brokenOctober: (w: World) => void
}

const CLASSIFICATION: Kind = {
  name: "classification",
  prefix: "reports/investor-classification/",
  runs: classificationParseRuns,
  tables: CLASSIFICATION_TABLES,
  dates: CLASSIFICATION_DATES,
  newerOctober: (w) =>
    republish(
      w,
      classificationItem("2026-10-30"),
      classificationFixture("2026-09-30")
    ),
  brokenOctober: (w) =>
    republish(
      w,
      classificationItem("2026-10-30"),
      classificationFixture("unsummed")
    ),
}

const INVESTOR_TYPE: Kind = {
  name: "investor-type",
  prefix: "reports/investor-type/",
  runs: investorTypeParseRuns,
  tables: INVESTOR_TYPE_TABLES,
  dates: ["2025-11-28", "2026-04-30", "2026-10-30"],
  newerOctober: (w) =>
    republish(
      w,
      investorTypeItem("2026-10-30"),
      investorTypeFixture("2026-04-30")
    ),
  brokenOctober: (w) =>
    republish(
      w,
      investorTypeItem("2026-10-30"),
      investorTypeFixture("unknown-header")
    ),
}

const parse = (
  { bucket, holdings }: World,
  { runs }: Pick<Kind, "runs"> | { runs: typeof above5ParseRuns },
  id: string
) =>
  TestClock.adjust("1 hour").pipe(
    Effect.andThen(
      runs.run(
        localSteps(
          Layer.mergeAll(
            bucket.layer,
            holdings.layer,
            archiveDbOf(bucket).layer,
            disclosureBucketOf(memoryBucket().layer)
          )
        ),
        {
          id: RunId.make(id),
          trigger: parseTriggerOf(id),
          startedAt: new Date("2026-11-14T14:00:00Z"),
        }
      )
    )
  )

// The kind's parse coverage as each held cell's state by its date.
const parseCoverage = ({ bucket, holdings, index }: World, { runs }: Kind) =>
  readAlone(runs.parseCoverageCells).pipe(
    Effect.provide(Layer.mergeAll(bucket.layer, holdings.layer, index.layer)),
    Effect.flatMap((cells) => expectedByMonth(cells, null)),
    Effect.map(({ parseCoverage: years }) =>
      Object.fromEntries(
        years.flatMap(({ months }) =>
          months.flatMap((month) =>
            month === null || month.state === "missing"
              ? []
              : [[month.date, month.state]]
          )
        )
      )
    )
  )

// Every date of `kind` in `state`, but October 30 in `october`.
const states = (kind: Kind, state: string, october = state) =>
  Object.fromEntries(
    kind.dates.map((date) => [date, date === "2026-10-30" ? october : state])
  )

for (const kind of [CLASSIFICATION, INVESTOR_TYPE])
  describe(`the ${kind.name} parse coverage`, () => {
    it.effect("shows each archived month not parsed yet", () =>
      Effect.gen(function* () {
        const w = world()
        yield* archive(w, "cron-2026-11-14T06")
        assert.deepStrictEqual(
          yield* parseCoverage(w, kind),
          states(kind, "not-parsed")
        )
      })
    )

    it.effect("shows each month parsed once its parse run parsed it", () =>
      Effect.gen(function* () {
        const w = world()
        yield* archive(w, "cron-2026-11-14T06")
        yield* parse(w, kind, "cron-2026-11-14")
        assert.deepStrictEqual(
          yield* parseCoverage(w, kind),
          states(kind, "parsed")
        )
      })
    )

    it.effect("shows a month stale once a newer version is archived", () =>
      Effect.gen(function* () {
        const w = world()
        yield* archive(w, "cron-2026-11-14T06")
        yield* parse(w, kind, "cron-2026-11-14")
        kind.newerOctober(w)
        yield* archive(w, "cron-2026-11-14T13")
        assert.deepStrictEqual(
          yield* parseCoverage(w, kind),
          states(kind, "parsed", "stale")
        )
      })
    )

    it.effect("shows a month stale when an older parser parsed it", () =>
      Effect.gen(function* () {
        const w = world()
        yield* archive(w, "cron-2026-11-14T06")
        yield* parse(w, kind, "cron-2026-11-14")
        w.holdings.database
          .prepare(
            `UPDATE ${kind.tables.month} SET parser_version = parser_version - 1 WHERE data_date = ?`
          )
          .run("2026-10-30")
        assert.deepStrictEqual(
          yield* parseCoverage(w, kind),
          states(kind, "parsed", "stale")
        )
      })
    )

    it.effect(
      "shows a month failed though it keeps older parsed holdings",
      () =>
        Effect.gen(function* () {
          const w = world()
          yield* archive(w, "cron-2026-11-14T06")
          yield* parse(w, kind, "cron-2026-11-14")
          kind.brokenOctober(w)
          yield* archive(w, "cron-2026-11-14T13")
          yield* parse(w, kind, "cron-2026-11-15")
          assert.deepStrictEqual(
            yield* parseCoverage(w, kind),
            states(kind, "parsed", "failed")
          )
        })
    )

    it.effect("shows a month failed that has no parsed holdings", () =>
      Effect.gen(function* () {
        const w = world()
        kind.brokenOctober(w)
        yield* archive(w, "cron-2026-11-14T06")
        yield* parse(w, kind, "cron-2026-11-14")
        assert.deepStrictEqual(
          yield* parseCoverage(w, kind),
          states(kind, "parsed", "failed")
        )
      })
    )

    it.effect(
      "shows a rejected month parsed once an admin's run reads it",
      () =>
        Effect.gen(function* () {
          const w = world()
          yield* archive(w, "cron-2026-11-14T06")
          yield* parse(w, kind, "cron-2026-11-14")
          rejectMonth(w.holdings, kind.tables, "2026-10-30")
          const failed = states(kind, "parsed", "failed")
          assert.deepStrictEqual(yield* parseCoverage(w, kind), failed)
          yield* parse(w, kind, "cron-2026-11-15")
          assert.deepStrictEqual(yield* parseCoverage(w, kind), failed)
          yield* parse(w, kind, "admin-1794801600000")
          assert.deepStrictEqual(
            yield* parseCoverage(w, kind),
            states(kind, "parsed")
          )
        })
    )

    it.effect("shows a month's later date when two share its month", () =>
      Effect.gen(function* () {
        const w = world()
        yield* archive(w, "cron-2026-11-14T06")
        yield* parse(w, kind, "cron-2026-11-14")
        // A report dated 2026-10-31, never parsed, indexed by the next run.
        w.bucket.objects.set(
          `${kind.prefix}2026-10-31/${"a".repeat(64)}.xlsx`,
          {
            body: "xlsx",
            contentType: "application/octet-stream",
            customMetadata: {},
          }
        )
        w.bucket.objects.set(
          `${kind.prefix}2026-10-31/${"a".repeat(64)}.2026-11-14T150000.000Z.0123456789abcdef.json`,
          { body: "{}", contentType: "application/json", customMetadata: {} }
        )
        yield* archive(w, "cron-2026-11-14T13")
        const { "2026-10-30": _october, ...earlier } = states(kind, "parsed")
        assert.deepStrictEqual(yield* parseCoverage(w, kind), {
          ...earlier,
          "2026-10-31": "not-parsed",
        })
      })
    )

    it.effect("takes each month's newest version from the report index", () =>
      Effect.gen(function* () {
        const w = world()
        yield* archive(w, "cron-2026-11-14T06")
        yield* parse(w, kind, "cron-2026-11-14")
        kind.newerOctober(w)
        yield* archive(w, "cron-2026-11-14T13")
        // The index alone holds what was archived: the bucket's reports are
        // gone.
        for (const key of w.bucket.objects.keys())
          if (key.startsWith("reports/")) w.bucket.objects.delete(key)
        assert.deepStrictEqual(
          yield* parseCoverage(w, kind),
          states(kind, "parsed", "stale")
        )
      })
    )
  })

describe("a monthly kind's missing months", () => {
  // Each by the year and place it is at in the grid.
  const missing = (w: World, { runs }: Kind) =>
    readAlone(runs.parseCoverageCells).pipe(
      Effect.provide(
        Layer.mergeAll(w.bucket.layer, w.holdings.layer, w.index.layer)
      ),
      Effect.flatMap((cells) => expectedByMonth(cells, null)),
      Effect.map(({ parseCoverage: years }) =>
        years.flatMap(({ year, months }) =>
          months.flatMap((month, i) =>
            month?.state === "missing"
              ? [`${year} ${i + 1} ${month.date} ${month.deadline}`]
              : []
          )
        )
      )
    )

  it.effect("are those between its first and newest held months", () =>
    Effect.gen(function* () {
      const w = world()
      yield* archive(w, "cron-2026-11-14T06")
      assert.deepStrictEqual(yield* missing(w, CLASSIFICATION), [
        "2026 4 2026-04 2026-05-07T13:00:00.000Z",
        "2026 6 2026-06 2026-07-07T13:00:00.000Z",
        "2026 7 2026-07 2026-08-07T13:00:00.000Z",
        "2026 8 2026-08 2026-09-07T13:00:00.000Z",
      ])
    })
  )

  it.effect("need no trading calendar for December 2025", () =>
    Effect.gen(function* () {
      const w = world()
      yield* archive(w, "cron-2026-11-14T06")
      // November 2025 is held.
      assert.strictEqual(
        (yield* missing(w, INVESTOR_TYPE))[0],
        "2025 12 2025-12 2026-01-07T13:00:00.000Z"
      )
    })
  )
})

describe("the two kinds' parse coverage", () => {
  it.effect("marks a month failed only in the kind whose run failed it", () =>
    Effect.gen(function* () {
      const w = world()
      // October 30 is a month of both kinds; only its classification report
      // is broken.
      CLASSIFICATION.brokenOctober(w)
      yield* archive(w, "cron-2026-11-14T06")
      yield* parse(w, CLASSIFICATION, "cron-2026-11-14")
      yield* parse(w, INVESTOR_TYPE, "cron-2026-11-14")
      assert.deepStrictEqual(
        yield* parseCoverage(w, CLASSIFICATION),
        states(CLASSIFICATION, "parsed", "failed")
      )
      assert.deepStrictEqual(
        yield* parseCoverage(w, INVESTOR_TYPE),
        states(INVESTOR_TYPE, "parsed")
      )

      // And the other way: an investor-type failure leaves the
      // classification month as its own run left it.
      CLASSIFICATION.newerOctober(w)
      INVESTOR_TYPE.brokenOctober(w)
      yield* archive(w, "cron-2026-11-14T13")
      yield* parse(w, CLASSIFICATION, "cron-2026-11-15")
      yield* parse(w, INVESTOR_TYPE, "cron-2026-11-15")
      assert.deepStrictEqual(
        yield* parseCoverage(w, CLASSIFICATION),
        states(CLASSIFICATION, "parsed")
      )
      assert.deepStrictEqual(
        yield* parseCoverage(w, INVESTOR_TYPE),
        states(INVESTOR_TYPE, "parsed", "failed")
      )
    })
  )
})

describe("the above-5% parse coverage", () => {
  // IDX listing every above-5% fixture's day, and the investor-type reports
  // its listed shares come from.
  const above5World = (): World => {
    const bucket = memoryBucket()
    return {
      idx: fakeIdx([...above5Items(), ...listedSharesItems()]),
      bucket,
      holdings: memoryHoldingsDb(),
      index: archiveDbOf(bucket),
    }
  }

  const parseAbove5 = (w: World, id: string) =>
    parse(w, INVESTOR_TYPE, id).pipe(
      Effect.andThen(parse(w, { runs: above5ParseRuns }, id))
    )

  const coverage = ({ bucket, holdings, index }: World) =>
    readAlone(above5ParseRuns.parseCoverageCells).pipe(
      Effect.provide(Layer.mergeAll(bucket.layer, holdings.layer, index.layer)),
      Effect.flatMap((cells) => expectedByDay(cells, null)),
      Effect.map((expected) => expected.parseCoverage)
    )

  const stocksOn = ({ holdings }: World, date: string) =>
    above5ParseRuns.stocksParsed(date).pipe(Effect.provide(holdings.layer))

  // Each month's row as its held days' day of month and state, by the
  // square's place in the row.
  const squares = (w: World) =>
    coverage(w).pipe(
      Effect.map((months) =>
        Object.fromEntries(
          months.map(({ month, days }) => [
            month,
            days.flatMap((day, i) =>
              day === null || day.state === "missing"
                ? []
                : [`${i + 1} ${day.date} ${day.state}`]
            ),
          ])
        )
      )
    )

  it.effect("lays out each archived trading day in its month's row", () =>
    Effect.gen(function* () {
      const w = above5World()
      yield* archive(w, "cron-2026-11-25T06")
      assert.deepStrictEqual(yield* squares(w), {
        "2026-06": [
          "11 2026-06-11 not-parsed",
          "12 2026-06-12 not-parsed",
          "24 2026-06-24 not-parsed",
          "25 2026-06-25 not-parsed",
        ],
        "2026-07": [],
        "2026-08": [],
        "2026-09": [],
        "2026-10": [],
        "2026-11": ["19 2026-11-19 not-parsed", "20 2026-11-20 not-parsed"],
      })
    })
  )

  it.effect(
    "marks the trading days missing between its first and newest held ones",
    () =>
      Effect.gen(function* () {
        const w = above5World()
        yield* archive(w, "cron-2026-11-25T06")
        const months = yield* coverage(w)
        const missing = (of: string) =>
          months
            .find(({ month }) => month === of)
            ?.days.flatMap((day, i) =>
              day?.state === "missing" ? [i + 1] : []
            )
        // 11, 12, 24 and 25 June are held; 16 June is a holiday.
        assert.deepStrictEqual(
          missing("2026-06"),
          [15, 17, 18, 19, 22, 23, 26, 29, 30]
        )
        // 19 and 20 November are held, and nothing after them.
        assert.deepStrictEqual(
          missing("2026-11"),
          [2, 3, 4, 5, 6, 9, 10, 11, 12, 13, 16, 17, 18]
        )
        assert.deepStrictEqual(months[0]?.days[14], {
          date: "2026-06-15",
          state: "missing",
          deadline: "2026-06-18T13:00:00.000Z",
          late: false,
        })
      })
  )

  it.effect(
    "marks each day parsed, and counts the stocks it holds, not its holders",
    () =>
      Effect.gen(function* () {
        const w = above5World()
        yield* archive(w, "cron-2026-11-25T06")
        yield* parseAbove5(w, "cron-2026-11-25")
        assert.deepStrictEqual((yield* squares(w))["2026-11"], [
          "19 2026-11-19 parsed",
          "20 2026-11-20 parsed",
        ])
        // 19 Nov lists 28 above-5% holders of 7 stocks.
        assert.strictEqual(yield* stocksOn(w, "2026-11-19"), 7)
        assert.strictEqual(yield* stocksOn(w, "2026-11-18"), 0)
      })
  )

  it.effect("marks a day failed with its run's message, keeping the rest", () =>
    Effect.gen(function* () {
      const w = above5World()
      yield* archive(w, "cron-2026-11-25T06")
      yield* parseAbove5(w, "cron-2026-11-25")
      republish(w, above5Item("2026-11-20"), above5Fixture("unknown-header"))
      yield* archive(w, "cron-2026-11-25T13")
      yield* parseAbove5(w, "cron-2026-11-26")
      const months = yield* coverage(w)
      assert.deepStrictEqual((yield* squares(w))["2026-06"], [
        "11 2026-06-11 parsed",
        "12 2026-06-12 parsed",
        "24 2026-06-24 parsed",
        "25 2026-06-25 parsed",
      ])
      const day = months.find(({ month }) => month === "2026-11")?.days[19]
      assert(day?.state === "failed")
      assert.strictEqual(day?.failure?.run, "cron-2026-11-26")
      assert.include(day?.failure?.message, "Perubahan")
      // Its older parsed holdings stay.
      assert.isNotNull(day?.parsed)
      assert.strictEqual(yield* stocksOn(w, "2026-11-20"), 7)
    })
  )
})
