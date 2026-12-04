import { assert, describe, it } from "@effect/vitest"
import type { StepConfig, WorkflowSteps } from "@workspace/server"
import { Cause, Duration, Effect, Exit, Layer } from "effect"
import { TestClock } from "effect/testing"

import { RunId } from "@/server/archive/run"
import { kseiArchiveRun } from "@/server/ksei/archive-run"
import { unlistedReport } from "@/server/ksei/listing"
import { WAYBACK_SEED } from "@/server/ksei/wayback-seed"

import { localSteps } from "../archive/local-steps.ts"
import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { type MemoryBucket, memoryBucket } from "../archive/memory-bucket.ts"
import {
  type FakeKsei,
  fakeKsei,
  fileOf,
  holdingsFixture,
  zipBody,
} from "./fake-ksei.ts"

const DOWNLOAD = "https://www.ksei.co.id/storage/Download/"

// The KSEI requests each step sent, by step name, and each step's config.
// Steps run one at a time.
const countingSteps = <R>(
  ksei: FakeKsei,
  steps: WorkflowSteps<R>,
  counts: Map<string, number>,
  configs = new Map<string, StepConfig | undefined>()
): WorkflowSteps<R> => ({
  do: (name, effect, config) =>
    Effect.suspend(() => {
      const before = ksei.requests.length
      configs.set(name, config)
      return steps
        .do(name, effect, config)
        .pipe(
          Effect.ensuring(
            Effect.sync(() => counts.set(name, ksei.requests.length - before))
          )
        )
    }),
})

const deepBackfill = (
  ksei: FakeKsei,
  bucket: MemoryBucket,
  id: string,
  counts = new Map<string, number>(),
  configs = new Map<string, StepConfig | undefined>(),
  startedAt = new Date("2026-11-14T03:00:00Z")
) =>
  kseiArchiveRun(
    countingSteps(
      ksei,
      localSteps(
        Layer.mergeAll(ksei.layer, bucket.layer, memoryArchiveDb().layer)
      ),
      counts,
      configs
    ),
    {
      id: RunId.make(id),
      trigger: "deep",
      startedAt,
    }
  )

// A KSEI that lists and serves nothing.
const kseiListingNothing = () => {
  const ksei = fakeKsei()
  for (const entries of Object.values(ksei.listings)) entries.length = 0
  ksei.files.clear()
  return ksei
}

const probeSteps = (names: Iterable<string>) =>
  [...names].filter((name) => name.startsWith("probe:"))

const serve = (ksei: FakeKsei, filename: string) =>
  ksei.files.set(
    `${DOWNLOAD}${filename}`,
    fileOf(zipBody(`text of ${filename}`))
  )

const recordOf = (bucket: MemoryBucket, filename: string) => {
  const records = [...bucket.objects.entries()].filter(
    ([key, { customMetadata }]) =>
      key.endsWith(".json") && customMetadata.filename === filename
  )
  assert.strictEqual(records.length, 1, `one record of ${filename}`)
  const [key, object] = records[0] ?? ["", undefined]
  return { key, record: JSON.parse(object?.body ?? "null") }
}

const reportPuts = (bucket: MemoryBucket) =>
  bucket.puts.filter((key) => key.startsWith("reports/"))

// Seeded from Wayback: both are in the committed seed.
const SEEDED_STATIS = "StatisEfek20230131.txt.zip"
const SEEDED_BALANCEPOS = "BalanceposEfek20210730.zip"
// June 2019's Kepemilikan Efek is in no seed: its period end is Friday the
// 28th.
const PROBED_BALANCEPOS = "BalanceposEfek20190628.zip"
// Before the archive's first month, November 2018: one seeded, one a probe
// would find.
const OLD_SEEDED = "StatisEfek20080131.txt.zip"
const OLD_UNSEEDED = "BalanceposEfek20181031.zip"

describe("the Wayback seed", () => {
  it.effect("names only KSEI reports, each once", () =>
    Effect.gen(function* () {
      assert.strictEqual(new Set(WAYBACK_SEED).size, WAYBACK_SEED.length)
      for (const filename of WAYBACK_SEED)
        assert.isDefined(yield* unlistedReport(filename), filename)
      assert.isUndefined(yield* unlistedReport("Nonexistent123.zip"))
    })
  )

  // The same names as scripts/ksei-wayback-seed.test.mts.
  it.effect("takes a filename only under its kind's own suffixes", () =>
    Effect.gen(function* () {
      for (const filename of [
        "StatisEfek20200131.txt.zip",
        "BalanceposEfek20200131.zip",
        "BalanceposEfek20081031.txt.zip",
      ])
        assert.isDefined(yield* unlistedReport(filename), filename)
      assert.isUndefined(yield* unlistedReport("StatisEfek20200131.zip"))
    })
  )
})

describe("a deep backfill", () => {
  it.effect(
    "stores seeded files with no listing, and probes the months still missing",
    () =>
      Effect.gen(function* () {
        assert.include(WAYBACK_SEED, SEEDED_STATIS)
        assert.include(WAYBACK_SEED, SEEDED_BALANCEPOS)
        assert.notInclude(WAYBACK_SEED, PROBED_BALANCEPOS)
        const ksei = fakeKsei()
        for (const filename of [
          SEEDED_STATIS,
          SEEDED_BALANCEPOS,
          PROBED_BALANCEPOS,
        ])
          serve(ksei, filename)
        const bucket = memoryBucket()

        const result = yield* deepBackfill(ksei, bucket, "deep-1763089200000")

        const seeded = recordOf(bucket, SEEDED_BALANCEPOS)
        assert.isTrue(
          seeded.key.startsWith("reports/securities-holdings/2021-07-30/")
        )
        assert.deepInclude(seeded.record, {
          kind: "securities-holdings",
          periodEnd: "2021-07-30",
          filename: SEEDED_BALANCEPOS,
          url: `${DOWNLOAD}${SEEDED_BALANCEPOS}`,
          listing: null,
        })
        assert.deepInclude(recordOf(bucket, SEEDED_STATIS).record, {
          kind: "securities-statistics",
          periodEnd: "2023-01-31",
          listing: null,
        })
        const probed = recordOf(bucket, PROBED_BALANCEPOS)
        assert.isTrue(
          probed.key.startsWith("reports/securities-holdings/2019-06-28/")
        )
        assert.deepInclude(probed.record, {
          url: `${DOWNLOAD}${PROBED_BALANCEPOS}`,
          listing: null,
        })
        // Newest first, each day under both names, stopping at the find.
        assert.deepStrictEqual(
          ksei.requests
            .filter(
              ({ method, url }) =>
                method === "HEAD" && url.includes("BalanceposEfek201906")
            )
            .map(({ url }) => url.slice(DOWNLOAD.length)),
          [
            "BalanceposEfek20190630.zip",
            "BalanceposEfek20190630.txt.zip",
            "BalanceposEfek20190629.zip",
            "BalanceposEfek20190629.txt.zip",
            "BalanceposEfek20190628.zip",
          ]
        )

        assert.deepInclude(result, {
          trigger: "deep",
          outcome: "complete",
          // The 72 listed and the three found.
          reportsAdded: 75,
          notStored: [],
        })
        assert.isNotNull(result.deep)
        const deep = result.deep!
        assert.deepStrictEqual(
          [...deep.foundFromSeed].sort(),
          [SEEDED_BALANCEPOS, SEEDED_STATIS].sort()
        )
        assert.deepStrictEqual(deep.foundByProbing, [PROBED_BALANCEPOS])
        const notFound = deep.monthsNotFound
        // Nothing serves May 2019's Statistik Efek.
        assert.include(notFound["securities-statistics"], "2019-05")
        for (const held of ["2021-07", "2019-06", "2023-11"])
          assert.notInclude(notFound["securities-holdings"], held)
        assert.notInclude(notFound["securities-statistics"], "2023-01")
        // Every month from November 2018 to October 2023, the last before
        // the KSEI listing range, but those found.
        assert.strictEqual(notFound["securities-statistics"][0], "2018-11")
        assert.strictEqual(notFound["securities-statistics"].length, 60 - 1)
        assert.strictEqual(notFound["securities-holdings"].length, 60 - 2)
      }),
    30_000
  )

  it.effect(
    "asks KSEI for nothing before the archive's first month",
    () =>
      Effect.gen(function* () {
        assert.include(WAYBACK_SEED, OLD_SEEDED)
        const ksei = fakeKsei()
        serve(ksei, OLD_SEEDED)
        serve(ksei, OLD_UNSEEDED)
        const bucket = memoryBucket()
        const counts = new Map<string, number>()

        const result = yield* deepBackfill(
          ksei,
          bucket,
          "deep-1763089200000",
          counts
        )

        const asked = ksei.requests.map(({ url }) => url)
        assert.notInclude(asked, `${DOWNLOAD}${OLD_SEEDED}`)
        assert.notInclude(asked, `${DOWNLOAD}${OLD_UNSEEDED}`)
        assert.deepStrictEqual(
          asked.filter((url) => /Efek(?:2017|20180)/.test(url)),
          []
        )
        assert.isFalse(
          reportPuts(bucket).some((key) =>
            /^reports\/[a-z-]+\/(?:200|201[0-7]|2018-(?:0|10))/.test(key)
          )
        )
        assert.deepInclude(result, { outcome: "complete", reportsAdded: 72 })
        // 2018 is probed for November and December only.
        assert.isAtMost(
          counts.get("probe:securities-holdings:2018") ?? 0,
          2 * 7 * 2
        )
        for (const kind of [
          "securities-statistics",
          "securities-holdings",
        ] as const)
          assert.deepStrictEqual(
            result.deep?.monthsNotFound[kind].slice(0, 3),
            ["2018-11", "2018-12", "2019-01"]
          )
      }),
    30_000
  )

  // The KSEI listing range is the 36 months ending at the last ended month in
  // WIB: `first` is its first month, `last` the month before it.
  it.effect.each([
    { startedAt: "2026-11-30T16:59:59Z", last: "2023-10", first: "2023-11" },
    { startedAt: "2026-11-30T17:00:00Z", last: "2023-11", first: "2023-12" },
    { startedAt: "2026-12-31T16:59:59Z", last: "2023-11", first: "2023-12" },
    { startedAt: "2026-12-31T17:00:00Z", last: "2023-12", first: "2024-01" },
    { startedAt: "2027-01-31T17:00:00Z", last: "2024-01", first: "2024-02" },
  ])(
    "started at $startedAt, probes up to $last and no month of the KSEI listing range",
    ({ startedAt, last, first }) =>
      Effect.gen(function* () {
        const ksei = kseiListingNothing()
        const counts = new Map<string, number>()

        const { deep } = yield* deepBackfill(
          ksei,
          memoryBucket(),
          "deep-1763089200000",
          counts,
          new Map(),
          new Date(startedAt)
        )

        for (const months of Object.values(deep!.monthsNotFound)) {
          assert.strictEqual(months[0], "2018-11")
          assert.strictEqual(months.at(-1), last)
        }
        const heads = ksei.requests
          .filter(({ method }) => method === "HEAD")
          .map(({ url }) => url)
        const inMonth = (month: string) =>
          heads.filter((url) => url.includes(`Efek${month.replace("-", "")}`))
        // Seven days: Statistik Efek under one name, Kepemilikan Efek two.
        assert.strictEqual(inMonth(last).length, 7 + 14)
        assert.deepStrictEqual(inMonth(first), [])
        const years = probeSteps(counts.keys()).map((name) => name.slice(-4))
        assert.strictEqual(years.sort().at(-1), last.slice(0, 4))
      }),
    30_000
  )

  it.effect(
    "gives a kind and year with nothing to probe no step",
    () =>
      Effect.gen(function* () {
        const ksei = kseiListingNothing()
        // January to October 2023, all of 2023 before the listing range.
        const seeded = WAYBACK_SEED.filter((name) =>
          /^StatisEfek2023(?:0\d|10)/.test(name)
        )
        assert.strictEqual(seeded.length, 10)
        // November and December 2018, found by probing.
        for (const filename of [
          ...seeded,
          "BalanceposEfek20181130.zip",
          "BalanceposEfek20181231.zip",
        ])
          serve(ksei, filename)
        const bucket = memoryBucket()
        const first = new Map<string, number>()
        const second = new Map<string, number>()

        yield* deepBackfill(ksei, bucket, "deep-1763089200000", first)
        yield* deepBackfill(ksei, bucket, "deep-1763175600000", second)

        // Held from the seed's files this same run stored.
        assert.notInclude([...first.keys()], "probe:securities-statistics:2023")
        assert.include([...first.keys()], "probe:securities-holdings:2018")
        assert.deepStrictEqual(probeSteps(second.keys()).sort(), [
          "probe:securities-holdings:2019",
          "probe:securities-holdings:2020",
          "probe:securities-holdings:2021",
          "probe:securities-holdings:2022",
          "probe:securities-holdings:2023",
          "probe:securities-statistics:2018",
          "probe:securities-statistics:2019",
          "probe:securities-statistics:2020",
          "probe:securities-statistics:2021",
          "probe:securities-statistics:2022",
        ])
      }),
    30_000
  )

  it.effect(
    "replayed across a month's end, keeps the steps it started with",
    () =>
      Effect.gen(function* () {
        const ksei = kseiListingNothing()
        const steps = localSteps(
          Layer.mergeAll(
            ksei.layer,
            memoryBucket().layer,
            memoryArchiveDb().layer
          )
        )
        // Each step's stored result, by name, as the Workflow runtime keeps
        // it. The instance is evicted once, before its step `evictedAt`.
        const stored = new Map<string, unknown>()
        const invoke = (evictedAt?: string) =>
          kseiArchiveRun(
            {
              do: (name, effect, config) =>
                Effect.suspend(() => {
                  if (stored.has(name))
                    return Effect.succeed(stored.get(name) as never)
                  if (name === evictedAt)
                    return Effect.die(new Error("evicted"))
                  return Effect.tap(steps.do(name, effect, config), (value) =>
                    Effect.sync(() => stored.set(name, value))
                  )
                }),
            },
            {
              id: RunId.make("deep-1801414740000"),
              trigger: "deep",
              startedAt,
            }
          )
        // The last minute of January 2027 in WIB.
        const startedAt = new Date("2027-01-31T16:59:00Z")
        yield* TestClock.setTime(startedAt.getTime())

        // Before any probe is planned, the worst case.
        const first = yield* Effect.exit(invoke("seed"))
        assert.isTrue(Exit.isFailure(first) && Cause.hasDies(first.cause))
        // February, in which a new run would probe January 2024 too.
        yield* TestClock.adjust("2 hours")
        const second = yield* Effect.exit(
          invoke("probe:securities-holdings:2021")
        )
        assert.isTrue(Exit.isFailure(second) && Cause.hasDies(second.cause))
        const { deep } = yield* invoke()

        assert.deepStrictEqual(
          [...new Set(probeSteps(stored.keys()).map((name) => name.slice(-4)))],
          ["2018", "2019", "2020", "2021", "2022", "2023"]
        )
        for (const months of Object.values(deep!.monthsNotFound))
          assert.strictEqual(months.at(-1), "2023-12")
      }),
    30_000
  )

  it.effect(
    "fetches nothing on a second run",
    () =>
      Effect.gen(function* () {
        const ksei = fakeKsei()
        for (const filename of [SEEDED_STATIS, PROBED_BALANCEPOS])
          serve(ksei, filename)
        const bucket = memoryBucket()
        const first = yield* deepBackfill(ksei, bucket, "deep-1763089200000")
        bucket.puts.length = 0
        ksei.requests.length = 0

        const second = yield* deepBackfill(ksei, bucket, "deep-1763175600000")

        assert.deepStrictEqual(reportPuts(bucket), [])
        // No file is downloaded: every GET of a file is a seeded name KSEI
        // doesn't serve.
        const fileGets = ksei.requests.filter(
          ({ method, url }) => method === "GET" && url.startsWith(DOWNLOAD)
        )
        assert.isAbove(fileGets.length, 0)
        for (const { url } of fileGets)
          assert.isFalse(ksei.files.has(url), `${url} downloaded again`)
        // Held months aren't probed again.
        assert.notInclude(
          ksei.requests.map(({ url }) => url),
          `${DOWNLOAD}BalanceposEfek20190630.zip`
        )
        assert.deepInclude(second, {
          outcome: "complete",
          reportsAdded: 0,
          newVersions: 0,
        })
        assert.deepStrictEqual(second.deep?.foundFromSeed, [])
        assert.deepStrictEqual(second.deep?.foundByProbing, [])
        assert.deepStrictEqual(
          second.deep?.monthsNotFound,
          first.deep?.monthsNotFound
        )
      }),
    30_000
  )

  it.effect(
    "stays inside a Workflow's limits when KSEI serves nothing unlisted",
    () =>
      Effect.gen(function* () {
        const ksei = fakeKsei()
        const bucket = memoryBucket()
        const counts = new Map<string, number>()

        const result = yield* deepBackfill(
          ksei,
          bucket,
          "deep-1763089200000",
          counts
        )

        const probes = [...counts].filter(([name]) => name.startsWith("probe:"))
        // One probe step per kind and year, 2018 to 2023.
        assert.strictEqual(probes.length, 2 * 6)
        assert.include(
          probes.map(([name]) => name),
          "probe:securities-holdings:2018"
        )
        // Twelve months of seven days under two names, at most.
        for (const [name, sent] of probes)
          assert.isAtMost(sent, 12 * 7 * 2, name)
        // Each instance may send 10,000 subrequests and run 10,000 steps
        // (docs/research/cloudflare-workflows-shareholding-archive.md).
        assert.isBelow(ksei.requests.length, 10_000)
        assert.isBelow(counts.size, 1_000)
        assert.strictEqual(result.outcome, "complete")
        assert.deepStrictEqual(result.deep?.foundFromSeed, [])
      }),
    30_000
  )

  it.effect(
    "gives each step time for the KSEI requests it sends in turn",
    () =>
      Effect.gen(function* () {
        const ksei = fakeKsei()
        serve(ksei, SEEDED_STATIS)
        serve(ksei, PROBED_BALANCEPOS)
        const configs = new Map<string, StepConfig | undefined>()

        yield* deepBackfill(
          ksei,
          memoryBucket(),
          "deep-1763089200000",
          new Map(),
          configs
        )

        const timeoutOf = (name: string) => {
          const timeout = configs.get(name)?.timeout
          return timeout === undefined ? undefined : Duration.toMillis(timeout)
        }
        // One request at a time, 2 minutes, and the archive's own calls in
        // turn at 2 s each: listing, healing and a run record for `plan`, a
        // file, a record and its row for a `report:`.
        assert.isAtLeast(timeoutOf("plan") ?? 0, 120_000 + 14 * 2_000)
        for (const name of [
          `report:${SEEDED_STATIS}`,
          `report:${PROBED_BALANCEPOS}`,
        ])
          assert.isAtLeast(timeoutOf(name) ?? 0, 120_000 + 4 * 2_000, name)
        // Twelve months, four at once, each up to seven days under two names
        // and a GET a day: 63 requests in turn at KSEI's slowest 8 s, and one
        // stuck request's 2 minutes.
        for (const name of [...configs.keys()].filter((step) =>
          step.startsWith("probe:")
        ))
          assert.isAtLeast(timeoutOf(name) ?? 0, 63 * 8_000 + 120_000, name)
        // `seed`, `probes` and `summary` ask KSEI nothing.
        assert.isUndefined(configs.get("seed"))
        assert.isTrue(configs.has("probes"))
        assert.isUndefined(configs.get("probes"))
        assert.isUndefined(configs.get("summary"))
      }),
    30_000
  )

  // KSEI's 31 December 2021 holiday file holds only government bonds.
  const HOLIDAY = "BalanceposEfek20211231.zip"
  const MONTH_END = "BalanceposEfek20211230.zip"
  const serveEmpty = (ksei: FakeKsei, filename: string) =>
    ksei.files.set(
      `${DOWNLOAD}${filename}`,
      fileOf(holdingsFixture("BalanceposEfek20261030-no-equity.zip"))
    )
  const serveReport = (ksei: FakeKsei, filename: string) =>
    ksei.files.set(
      `${DOWNLOAD}${filename}`,
      fileOf(holdingsFixture("BalanceposEfek20261030.zip"))
    )
  const headsIn = (ksei: FakeKsei, yyyymm: string) =>
    ksei.requests
      .filter(
        ({ method, url }) =>
          method === "HEAD" && url.includes(`BalanceposEfek${yyyymm}`)
      )
      .map(({ url }) => url.slice(DOWNLOAD.length))

  it.effect(
    "stores an empty holdings file it finds, and probes on, earlier in the month",
    () =>
      Effect.gen(function* () {
        const ksei = kseiListingNothing()
        serveEmpty(ksei, HOLIDAY)
        serveReport(ksei, MONTH_END)
        const bucket = memoryBucket()

        const result = yield* deepBackfill(ksei, bucket, "deep-1763089200000")

        recordOf(bucket, HOLIDAY)
        recordOf(bucket, MONTH_END)
        assert.deepStrictEqual(
          [...(result.deep?.foundByProbing ?? [])].sort(),
          [MONTH_END, HOLIDAY]
        )
        assert.notInclude(
          result.deep?.monthsNotFound["securities-holdings"] ?? [],
          "2021-12"
        )
        // It stops at the month end it found.
        assert.deepStrictEqual(headsIn(ksei, "202112"), [HOLIDAY, MONTH_END])
        assert.strictEqual(result.outcome, "complete")
      }),
    30_000
  )

  it.effect(
    "probes a held month whose every report is empty again, from the day before the earliest",
    () =>
      Effect.gen(function* () {
        const ksei = kseiListingNothing()
        serveEmpty(ksei, HOLIDAY)
        const bucket = memoryBucket()
        const first = yield* deepBackfill(ksei, bucket, "deep-1763089200000")
        recordOf(bucket, HOLIDAY)
        // It found no report besides the empty one.
        assert.include(
          first.deep?.monthsNotFound["securities-holdings"] ?? [],
          "2021-12"
        )

        serveReport(ksei, MONTH_END)
        ksei.requests.length = 0
        const second = yield* deepBackfill(ksei, bucket, "deep-1763175600000")

        assert.deepStrictEqual(second.deep?.foundByProbing, [MONTH_END])
        recordOf(bucket, MONTH_END)
        assert.deepStrictEqual(headsIn(ksei, "202112"), [MONTH_END])
        assert.notInclude(
          second.deep?.monthsNotFound["securities-holdings"] ?? [],
          "2021-12"
        )

        // A month with a non-empty report is held.
        ksei.requests.length = 0
        yield* deepBackfill(ksei, bucket, "deep-1763262000000")
        assert.deepStrictEqual(headsIn(ksei, "202112"), [])
      }),
    30_000
  )

  it.effect(
    "is partial when a probe keeps failing, and lists none of its months",
    () =>
      Effect.gen(function* () {
        const ksei = fakeKsei()
        ksei.files.set(`${DOWNLOAD}StatisEfek20200531.txt.zip`, {
          ...fileOf(zipBody("May 2020")),
          status: 503,
        })
        const bucket = memoryBucket()

        const result = yield* deepBackfill(ksei, bucket, "deep-1763089200000")

        assert.strictEqual(result.outcome, "partial")
        assert.deepStrictEqual(
          result.deep?.probeFailures.map(({ kind, year }) => ({ kind, year })),
          [{ kind: "securities-statistics", year: 2020 }]
        )
        assert.include(result.deep?.probeFailures[0]?.message ?? "", "503")
        const statistics =
          result.deep?.monthsNotFound["securities-statistics"] ?? []
        assert.notInclude(statistics, "2020-05")
        assert.notInclude(statistics, "2020-02")
        assert.include(statistics, "2019-12")
        assert.include(
          result.deep?.monthsNotFound["securities-holdings"] ?? [],
          "2020-05"
        )
      }),
    30_000
  )

  it.effect(
    "fails a probe KSEI answers 429, rather than finding its month absent",
    () =>
      Effect.gen(function* () {
        const ksei = fakeKsei()
        ksei.files.set(`${DOWNLOAD}BalanceposEfek20200331.zip`, {
          ...fileOf(zipBody("March 2020")),
          status: 429,
        })
        const bucket = memoryBucket()

        const result = yield* deepBackfill(ksei, bucket, "deep-1763089200000")

        assert.strictEqual(result.outcome, "partial")
        assert.deepStrictEqual(
          result.deep?.probeFailures.map(({ kind, year }) => ({ kind, year })),
          [{ kind: "securities-holdings", year: 2020 }]
        )
        assert.include(result.deep?.probeFailures[0]?.message ?? "", "429")
        assert.notInclude(
          result.deep?.monthsNotFound["securities-holdings"] ?? [],
          "2020-03"
        )
      }),
    30_000
  )
})
