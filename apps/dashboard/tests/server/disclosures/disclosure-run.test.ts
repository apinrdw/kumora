import { assert, describe, it } from "@effect/vitest"
import { createHash } from "node:crypto"
import { WibDate } from "@workspace/relay"
import { DateTime, Effect, Option } from "effect"

import { FIRST_DISCLOSURE_DAY } from "@/server/disclosures/disclosure-day"
import {
  FILES_PER_RUN,
  RETRIES_PER_RUN,
} from "@/server/disclosures/archive-run"
import { disclosureDayDetail } from "@/server/disclosures/day-detail"
import { DisclosureKey } from "@/server/disclosures/key"
import {
  MAX_DAY_DISCLOSURES,
  MAX_KEY_LENGTH,
  MAX_PAGE_BYTES,
  MAX_PATH_LENGTH,
  PAGE_SIZE,
} from "@/server/disclosures/listing"

import type {
  MemoryArchiveDb,
  memoryArchiveDb,
} from "../archive/memory-archive-db.ts"
import type { MemoryBucket } from "../archive/memory-bucket.ts"
import { storedRun } from "../archive/runs.ts"
import {
  bodyOf,
  type FakeIdx,
  fileRequests,
  keyOf,
  pathOf,
  publish,
  type Published,
  publishRecorded,
  RECORDED,
  replyOf,
} from "./fake-idx.ts"
import { seedHistory } from "./seed-history.ts"
import { NOW, world } from "./world.ts"

const DISCLOSURE_RUN = { archive: "disclosure", runKind: "archive" } as const

const SEVEN_DAYS = 7 * 24 * 60 * 60_000

const NAV: Published = {
  stamp: "20261124230949",
  number: "02894/FMS/OPS-BTIM/XI/26",
  files: ["nav.pdf", "nav_lamp1.pdf"],
}

// The day before the 7 days the run lists, the first it backfills.
const OLDER_DAY = WibDate.make("2026-11-19")

// A disclosure of OLDER_DAY.
const OLDER: Published = {
  stamp: "20261119081455",
  number: "092/KIC-CS/XI/2026",
  files: ["a.pdf"],
}

// The days the test's runs listed, YYYYMMDD, each once, in order.
const listedDates = (idx: FakeIdx) => [
  ...new Set(
    idx.requests
      .map((url) => new URL(url))
      .filter((url) => url.pathname.endsWith("/GetAnnouncement"))
      .map((url) => url.searchParams.get("dateFrom") ?? "")
  ),
]

const encoded = (published: Published) =>
  `disclosures/${encodeURIComponent(keyOf(published))}`

// Lists `day` whole in the index, with `files` waiting attachments, each
// having failed once when `failedAt` is set. IDX answers 404 for them.
const seedWaiting = (
  { database }: ReturnType<typeof memoryArchiveDb>,
  day: string,
  files: number,
  failedAt: string | null
) => {
  database
    .prepare(
      "INSERT INTO disclosure_day (day, listed_at) VALUES (?, ?) " +
        "ON CONFLICT (day) DO UPDATE SET complete_at = NULL"
    )
    .run(day, `${day}T20:00:00.000Z`)
  const insert = database.prepare(
    "INSERT INTO disclosure_attachment " +
      "(disclosure_key, path, day, object_key, first_failed_at, last_error) " +
      "VALUES (?, ?, ?, ?, ?, 'IDX answered 404')"
  )
  for (let n = 0; n < files; n++)
    insert.run(
      `${day.replaceAll("-", "")}090000-W/1`,
      pathOf(`w${day}-${n}.pdf`),
      day,
      `w/${day}/${n}`,
      failedAt
    )
}

const FAILED_AT = "2026-11-25T03:00:00.000Z"

// `count` days from `first` on.
const daysFrom = (first: string, count: number) =>
  Array.from({ length: count }, (_, back) =>
    new Date(Date.parse(first) + back * 86_400_000).toISOString().slice(0, 10)
  )

const keysOf = (bucket: MemoryBucket, published: Published) =>
  [...bucket.objects.keys()]
    .filter((key) => key.startsWith(`${encoded(published)}/`))
    .sort()

const json = (bucket: MemoryBucket, key: string) =>
  JSON.parse(bucket.objects.get(key)?.body ?? "null")

const filesOf = (idx: FakeIdx) => fileRequests(idx).sort()

describe("a disclosure run", () => {
  it.effect(
    "stores both versions of a disclosure and their attachments under its key",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, run } = world()
        publish(idx, NAV)

        const result = yield* run()

        assert.deepStrictEqual(keysOf(bucket, NAV), [
          `${encoded(NAV)}/en.json`,
          `${encoded(NAV)}/files${pathOf("nav.pdf")}`,
          `${encoded(NAV)}/files${pathOf("nav_lamp1.pdf")}`,
          `${encoded(NAV)}/id.json`,
        ])
        // Each version as IDX listed it.
        assert.deepStrictEqual(
          json(bucket, `${encoded(NAV)}/id.json`),
          replyOf(NAV, "id")
        )
        assert.deepStrictEqual(
          json(bucket, `${encoded(NAV)}/en.json`),
          replyOf(NAV, "en")
        )
        assert.strictEqual(
          bucket.fileAt(`${encoded(NAV)}/files${pathOf("nav.pdf")}`)?.body,
          bodyOf(pathOf("nav.pdf"))
        )
        // Both versions list both files: each is downloaded once.
        assert.deepStrictEqual(filesOf(idx), [
          pathOf("nav.pdf"),
          pathOf("nav_lamp1.pdf"),
        ])
        assert.deepInclude(result, {
          outcome: "complete",
          versionsAdded: 2,
          attachmentsStored: 2,
          attachmentsWaiting: 0,
          notStored: [],
        })
        assert.deepStrictEqual(result.days, [
          WibDate.make("2026-11-26"),
          WibDate.make("2026-11-25"),
          WibDate.make("2026-11-24"),
          WibDate.make("2026-11-23"),
          WibDate.make("2026-11-22"),
          WibDate.make("2026-11-21"),
          WibDate.make("2026-11-20"),
        ])
      })
  )

  it.effect("reads only www.idx.id", () =>
    Effect.gen(function* () {
      const { idx, run } = world()
      publish(idx, NAV)
      yield* run()
      assert.isNotEmpty(idx.requests)
      for (const url of idx.requests)
        assert.strictEqual(new URL(url).host, "www.idx.id")
    })
  )

  it.effect("records its result in ArchiveDb", () =>
    Effect.gen(function* () {
      const { idx, db, run } = world()
      publish(idx, NAV)
      const result = yield* run()
      assert.deepStrictEqual(
        storedRun(db, DISCLOSURE_RUN, result.id),
        JSON.parse(JSON.stringify(result))
      )
    })
  )

  it.effect(
    "stores a version listed later, inside the 7 days, without fetching its files again",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, run } = world()
        publish(idx, NAV, ["id"])
        const first = yield* run()
        assert.deepInclude(first, { versionsAdded: 1, attachmentsStored: 2 })
        assert.notInclude(keysOf(bucket, NAV), `${encoded(NAV)}/en.json`)

        // IDX adds the English version two days later.
        idx.versions.en.push(replyOf(NAV, "en"))
        idx.requests.length = 0
        const later = yield* run(new Date("2026-11-28T03:00:00Z"))

        assert.deepStrictEqual(
          json(bucket, `${encoded(NAV)}/en.json`),
          replyOf(NAV, "en")
        )
        assert.deepInclude(later, {
          outcome: "complete",
          versionsAdded: 1,
          attachmentsStored: 0,
        })
        assert.deepStrictEqual(fileRequests(idx), [])
      })
  )

  it.effect("stores a file only one version lists under the same key", () =>
    Effect.gen(function* () {
      const { idx, bucket, run } = world()
      publish(idx, NAV, ["id"])
      publish(idx, { ...NAV, files: ["nav.pdf", "nav_en.pdf"] }, ["en"])

      const result = yield* run()

      assert.deepInclude(result, { versionsAdded: 2, attachmentsStored: 3 })
      assert.deepStrictEqual(
        keysOf(bucket, NAV).filter((key) => key.includes("/files/")),
        [
          `${encoded(NAV)}/files${pathOf("nav.pdf")}`,
          `${encoded(NAV)}/files${pathOf("nav_en.pdf")}`,
          `${encoded(NAV)}/files${pathOf("nav_lamp1.pdf")}`,
        ]
      )
    })
  )

  it.effect("downloads nothing again on a second run over the same days", () =>
    Effect.gen(function* () {
      const { idx, bucket, run } = world()
      publish(idx, NAV)
      yield* run()
      idx.requests.length = 0
      const puts = bucket.puts.length

      const second = yield* run()

      assert.deepStrictEqual(fileRequests(idx), [])
      assert.strictEqual(bucket.puts.length, puts)
      assert.deepInclude(second, {
        outcome: "complete",
        versionsAdded: 0,
        attachmentsStored: 0,
      })
    })
  )

  it.effect("never rewrites a stored version IDX later lists differently", () =>
    Effect.gen(function* () {
      const { idx, bucket, run } = world()
      publish(idx, NAV)
      yield* run()
      idx.versions.id.splice(
        0,
        1,
        replyOf({ ...NAV, title: "Laporan Bulanan (ralat)" }, "id")
      )

      yield* run()

      assert.deepStrictEqual(
        json(bucket, `${encoded(NAV)}/id.json`),
        replyOf(NAV, "id")
      )
    })
  )

  it.effect("keeps every disclosure of the 7 days, and none outside them", () =>
    Effect.gen(function* () {
      const { idx, bucket, run } = world()
      const oldest = { ...NAV, stamp: "20261120080000", number: "A/1" }
      // Further back than one run's backfill reaches.
      const tooOld = { ...NAV, stamp: "20250101235959", number: "A/2" }
      const broker = { ...NAV, stamp: "20261126090000", number: "B/3" }
      for (const published of [oldest, tooOld, broker]) publish(idx, published)

      const result = yield* run()

      assert.strictEqual(result.versionsAdded, 4)
      assert.isNotEmpty(keysOf(bucket, oldest))
      assert.isNotEmpty(keysOf(bucket, broker))
      assert.isEmpty(keysOf(bucket, tooOld))
    })
  )

  it.effect(
    "leaves the run partial when a file fails, and stores it on a later run",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, run } = world()
        publish(idx, NAV)
        idx.files.set(pathOf("nav_lamp1.pdf"), { body: "", status: 503 })

        const first = yield* run()

        assert.deepInclude(first, {
          outcome: "partial",
          attachmentsStored: 1,
          attachmentsWaiting: 1,
        })
        assert.deepStrictEqual(first.notStored, [
          {
            disclosure: DisclosureKey.make(keyOf(NAV)),
            path: pathOf("nav_lamp1.pdf"),
            message: "IDX answered 503",
          },
        ])
        assert.notInclude(
          keysOf(bucket, NAV),
          `${encoded(NAV)}/files${pathOf("nav_lamp1.pdf")}`
        )

        idx.files.set(pathOf("nav_lamp1.pdf"), {
          body: bodyOf(pathOf("nav_lamp1.pdf")),
        })
        idx.requests.length = 0
        const later = yield* run()

        assert.deepInclude(later, {
          outcome: "complete",
          attachmentsStored: 1,
          attachmentsWaiting: 0,
          notStored: [],
        })
        assert.deepStrictEqual(fileRequests(idx), [pathOf("nav_lamp1.pdf")])
        assert.include(
          keysOf(bucket, NAV),
          `${encoded(NAV)}/files${pathOf("nav_lamp1.pdf")}`
        )
      })
  )

  it.effect(
    "stores a file however large IDX serves it",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, run } = world()
        publish(idx, NAV)
        const large = "%PDF-1.4 ".padEnd(48 * 1024 * 1024, "x")
        idx.files.set(pathOf("nav_lamp1.pdf"), { body: large })

        const result = yield* run()

        assert.deepInclude(result, {
          outcome: "complete",
          attachmentsStored: 2,
          notStored: [],
        })
        assert.strictEqual(
          bucket.fileAt(`${encoded(NAV)}/files${pathOf("nav_lamp1.pdf")}`)
            ?.bytes?.length,
          large.length
        )
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "retries a failing file each run while its failures span less than 7 days",
    () =>
      Effect.gen(function* () {
        const { idx, run } = world()
        publish(idx, OLDER)
        idx.files.set(pathOf("a.pdf"), { body: "", status: 404 })

        const first = yield* run()
        idx.requests.length = 0
        const later = yield* run(new Date(NOW.getTime() + SEVEN_DAYS - 1000))

        for (const result of [first, later])
          assert.deepInclude(result, {
            outcome: "partial",
            attachmentsWaiting: 1,
          })
        assert.strictEqual(later.backfillDays[0], OLDER_DAY)
        assert.deepStrictEqual(fileRequests(idx), [pathOf("a.pdf")])
      })
  )

  it.effect(
    "stops retrying a file once its failures span 7 days, and completes its day",
    () =>
      Effect.gen(function* () {
        const { idx, run } = world()
        publish(idx, OLDER)
        idx.files.set(pathOf("a.pdf"), { body: "", status: 404 })

        yield* run()
        const marking = yield* run(new Date(NOW.getTime() + SEVEN_DAYS))
        assert.deepInclude(marking, { attachmentsWaiting: 0 })
        idx.requests.length = 0

        const after = yield* run(
          new Date(NOW.getTime() + SEVEN_DAYS + 15 * 60_000)
        )

        assert.deepStrictEqual(fileRequests(idx), [])
        assert.notInclude(after.backfillDays, OLDER_DAY)
        assert.notInclude(listedDates(idx), "20261119")
      })
  )

  it.effect(
    "leaves no failure recorded against a file that downloads before 7 days",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        publish(idx, OLDER)
        idx.files.set(pathOf("a.pdf"), { body: "", status: 503 })
        yield* run()

        idx.files.set(pathOf("a.pdf"), { body: bodyOf(pathOf("a.pdf")) })
        const later = yield* run(new Date(NOW.getTime() + SEVEN_DAYS - 1000))

        assert.deepInclude(later, { attachmentsWaiting: 0 })
        assert.deepStrictEqual(
          db.database
            .prepare(
              "SELECT stored_at IS NOT NULL AS stored, first_failed_at, " +
                "last_error, unavailable_at FROM disclosure_attachment"
            )
            .all(),
          [
            {
              stored: 1,
              first_failed_at: null,
              last_error: null,
              unavailable_at: null,
            },
          ]
        )
      })
  )

  it.effect(
    "records IDX's answer to a file's last failed download, and clears it once stored",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        publish(idx, OLDER)
        const lastStatus = () =>
          db.database
            .prepare("SELECT last_status FROM disclosure_attachment")
            .all()
        idx.files.set(pathOf("a.pdf"), { body: "", status: 404 })
        yield* run()
        assert.deepStrictEqual(lastStatus(), [{ last_status: 404 }])

        idx.files.set(pathOf("a.pdf"), { body: "", status: 503 })
        yield* run(new Date(NOW.getTime() + 15 * 60_000))
        assert.deepStrictEqual(lastStatus(), [{ last_status: 503 }])

        idx.files.set(pathOf("a.pdf"), { body: bodyOf(pathOf("a.pdf")) })
        yield* run(new Date(NOW.getTime() + 30 * 60_000))
        assert.deepStrictEqual(lastStatus(), [{ last_status: null }])
      })
  )

  it.effect(
    "indexes a file its bucket holds without asking IDX again, when indexing it failed",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, db, run } = world()
        publish(idx, OLDER)
        // The file is in the bucket, then its index row fails to say so,
        // and IDX no longer serves it when the step is retried.
        db.failBatch = (sql) => {
          if (!sql.some((each) => each.includes("SET stored_at"))) return false
          db.failBatch = undefined
          idx.files.set(pathOf("a.pdf"), { body: "", status: 404 })
          return true
        }

        const result = yield* run()

        assert.deepInclude(result, {
          outcome: "complete",
          attachmentsStored: 1,
          attachmentsWaiting: 0,
          notStored: [],
        })
        assert.deepStrictEqual(fileRequests(idx), [pathOf("a.pdf")])
        assert.deepStrictEqual(
          db.database
            .prepare("SELECT bytes, first_failed_at FROM disclosure_attachment")
            .all(),
          [
            {
              bytes: bodyOf(pathOf("a.pdf")).length,
              first_failed_at: null,
            },
          ]
        )
        assert.strictEqual(
          bucket.fileAt(`${encoded(OLDER)}/files${pathOf("a.pdf")}`)?.body,
          bodyOf(pathOf("a.pdf"))
        )
      })
  )

  it.effect(
    "indexes a stored version's files from the bucket when indexing it failed and IDX then lists it differently",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, db, run } = world()
        publish(idx, NAV, ["id"])
        const edited = { ...NAV, files: ["nav_new.pdf"] }
        db.failBatch = (sql) => {
          if (!sql.some((each) => each.includes("INTO disclosure_version")))
            return false
          db.failBatch = undefined
          idx.versions.id.splice(0, 1, replyOf(edited, "id"))
          publish(idx, edited, [])
          return true
        }

        const result = yield* run()

        assert.deepStrictEqual(
          json(bucket, `${encoded(NAV)}/id.json`),
          replyOf(NAV, "id")
        )
        assert.deepStrictEqual(filesOf(idx), [
          pathOf("nav.pdf"),
          pathOf("nav_lamp1.pdf"),
        ])
        assert.deepInclude(result, {
          outcome: "complete",
          versionsAdded: 1,
          attachmentsStored: 2,
        })
      })
  )

  it.effect("fails with IDX's answer when a listing can't be read", () =>
    Effect.gen(function* () {
      const { idx, db, run } = world()
      publish(idx, NAV)
      idx.listingResponse = () => new Response("busy", { status: 500 })

      const failed = yield* Effect.flip(run())

      assert.strictEqual(failed._tag, "StepFailed")
      const [row] = db.database
        .prepare("SELECT record FROM run WHERE archive = 'disclosure'")
        .all() as Array<{ record: string }>
      const record = JSON.parse(row?.record ?? "null")
      assert.strictEqual(record.outcome, "failed")
      assert.match(
        record.error,
        /^IDX's disclosures of 2026-11-26 \(id\) answered 500 \(https:\/\/www\.idx\.id\/primary\/ListedCompany\/GetAnnouncement\?/
      )
      assert.deepStrictEqual(fileRequests(idx), [])
    })
  )

  it.effect(
    "stores the 7 days' files and the next older days when an older day's listing can't be read, and lists that day on a later run",
    () =>
      Effect.gen(function* () {
        const { idx, run } = world()
        const second: Published = {
          stamp: "20261118090000",
          number: "093/KIC",
          files: ["b.pdf"],
        }
        for (const published of [OLDER, second, NAV]) publish(idx, published)
        idx.listingResponse = (url) =>
          url.searchParams.get("dateFrom") === "20261119"
            ? new Response("busy", { status: 500 })
            : undefined

        const first = yield* run()

        assert.deepInclude(first, { outcome: "partial", error: null })
        assert.deepStrictEqual(fileRequests(idx), [
          pathOf("nav.pdf"),
          pathOf("nav_lamp1.pdf"),
          pathOf("b.pdf"),
        ])
        assert.notInclude(first.backfillDays, OLDER_DAY)
        assert.strictEqual(first.backfillDays[0], "2026-11-18")
        assert.deepStrictEqual(
          first.unlistedDays.map(({ day }) => day),
          [OLDER_DAY]
        )
        assert.match(
          first.unlistedDays[0]?.message ?? "",
          /^IDX's disclosures of 2026-11-19 \(id\) answered 500/
        )

        idx.listingResponse = undefined
        idx.requests.length = 0
        const later = yield* run()

        assert.strictEqual(later.backfillDays[0], OLDER_DAY)
        assert.deepStrictEqual(later.unlistedDays, [])
        assert.deepStrictEqual(fileRequests(idx), [pathOf("a.pdf")])
      })
  )

  it.effect("fails when IDX's listing changes shape", () =>
    Effect.gen(function* () {
      const { idx, db, run } = world()
      idx.listingResponse = () => Response.json({ Results: [] })

      yield* Effect.flip(run())

      const [row] = db.database
        .prepare("SELECT record FROM run WHERE archive = 'disclosure'")
        .all() as Array<{ record: string }>
      assert.match(
        JSON.parse(row?.record ?? "null").error,
        /^IDX's disclosures no longer match their Schema/
      )
    })
  )

  it.effect(
    "skips a malformed entry, records it on the run, and stores the rest of its day",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, run } = world()
        publish(idx, NAV)
        // An Id2 without its language suffix.
        const unkeyed = replyOf(
          { stamp: "20261125100000", number: "U/1", files: [] },
          "id"
        )
        idx.versions.id.push({
          ...unkeyed,
          pengumuman: { ...unkeyed.pengumuman, Id2: "20261125100000-U/1" },
        })
        // An attachment whose FullSavePath isn't a URL, beside one that is.
        const badPath: Published = {
          stamp: "20261125110000",
          number: "B/1",
          files: ["ok.pdf"],
        }
        publish(idx, badPath, ["id"])
        const [listed] = idx.versions.id.slice(-1)
        if (listed === undefined) return assert.fail("no reply")
        idx.versions.id[idx.versions.id.length - 1] = {
          ...listed,
          attachments: [...listed.attachments, { FullSavePath: "not a url" }],
        }
        // A reply far larger than IDX's usual ~3.5 KB.
        const long: Published = {
          stamp: "20261125120000",
          number: "L/1",
          files: [],
          title: "x".repeat(64 * 1024),
        }
        publish(idx, long, ["id"])

        const result = yield* run()

        assert.deepInclude(result, {
          outcome: "partial",
          versionsAdded: 4,
          attachmentsStored: 3,
          attachmentsWaiting: 0,
          entriesSkipped: 2,
        })
        assert.deepStrictEqual(result.skipped, [
          "IDX listed a disclosure on 2026-11-25 (id) whose Id2 isn't a publish time and number: 20261125100000-U/1",
          `IDX listed disclosure ${keyOf(badPath)} (id) with an attachment at not a url, not a URL of at most ${MAX_PATH_LENGTH} characters`,
        ])
        assert.deepStrictEqual(keysOf(bucket, badPath), [
          `${encoded(badPath)}/files${pathOf("ok.pdf")}`,
          `${encoded(badPath)}/id.json`,
        ])
        assert.deepStrictEqual(
          json(bucket, `${encoded(long)}/id.json`),
          replyOf(long, "id")
        )
        assert.isNotEmpty(keysOf(bucket, NAV))
      })
  )

  it.effect("skips a disclosure whose Id2 names a day the calendar lacks", () =>
    Effect.gen(function* () {
      const { idx, run } = world()
      publish(idx, NAV)
      const reply = replyOf(
        { stamp: "20261125100000", number: "F/30", files: [] },
        "id"
      )
      idx.versions.id.push({
        ...reply,
        pengumuman: { ...reply.pengumuman, Id2: "20260230100000-F/30_id-id" },
      })

      const result = yield* run()

      assert.deepInclude(result, {
        outcome: "partial",
        versionsAdded: 2,
        entriesSkipped: 1,
      })
      assert.deepStrictEqual(result.skipped, [
        "IDX listed a disclosure on 2026-11-25 (id) whose Id2 isn't a publish time and number: 20260230100000-F/30_id-id",
      ])
    })
  )

  // As IDX seems to have listed one on 2026-12-23, seconds after a batch.
  it.effect("skips a disclosure whose Id2 is null until IDX fills it in", () =>
    Effect.gen(function* () {
      const { idx, run } = world()
      publish(idx, NAV)
      const reply = replyOf(
        { stamp: "20261125100000", number: "N/1", files: [] },
        "id"
      )
      const index = idx.versions.id.push({
        ...reply,
        pengumuman: { ...reply.pengumuman, Id2: null },
      })

      const first = yield* run()

      assert.deepInclude(first, {
        outcome: "partial",
        versionsAdded: 2,
        entriesSkipped: 1,
      })
      assert.deepStrictEqual(first.skipped, [
        "IDX listed a disclosure on 2026-11-25 (id) whose Id2 isn't a publish time and number: null",
      ])

      idx.versions.id[index - 1] = reply
      const second = yield* run()

      assert.deepInclude(second, { versionsAdded: 1, entriesSkipped: 0 })
    })
  )

  it.effect("fails when a disclosure has no Id2 field", () =>
    Effect.gen(function* () {
      const { idx, run } = world()
      const { Id2: _, ...pengumuman } = replyOf(NAV, "id").pengumuman
      idx.listingResponse = () =>
        Response.json({
          ResultCount: 1,
          Replies: [{ pengumuman, attachments: [] }],
        })

      const error = yield* Effect.flip(run())

      assert.match(String(error), /no longer match their Schema: Missing key/)
    })
  )

  it.effect(
    "completes a backfilled day despite a malformed entry, and never lists it again",
    () =>
      Effect.gen(function* () {
        const { idx, run } = world()
        publish(idx, OLDER)
        const unkeyed = replyOf(
          { stamp: "20261119100000", number: "U/1", files: [] },
          "en"
        )
        idx.versions.en.push({
          ...unkeyed,
          pengumuman: { ...unkeyed.pengumuman, Id2: "not an id" },
        })

        const first = yield* run()
        assert.deepInclude(first, { outcome: "partial", entriesSkipped: 1 })
        idx.requests.length = 0

        const second = yield* run()

        assert.notInclude(second.backfillDays, OLDER_DAY)
        assert.notInclude(listedDates(idx), "20261119")
      })
  )

  it.effect("reads a day IDX lists on more than one page", () =>
    Effect.gen(function* () {
      const { idx, run } = world()
      for (let n = 0; n < PAGE_SIZE + 1; n++)
        publish(idx, { stamp: "20261125100000", number: `P/${n}`, files: [] }, [
          "id",
        ])

      const result = yield* run()

      assert.strictEqual(result.versionsAdded, PAGE_SIZE + 1)
    })
  )

  // IDX's English listing of 2024-10-03 repeats one 4.6 MB reply 9 times in
  // a row (apinrdw/kumora#1085): a full page of it is over MAX_PAGE_BYTES,
  // and only a page of one reply fits.
  it.effect(
    "lists a day whose full pages are over MAX_PAGE_BYTES in smaller pages, each version once",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        const published = Array.from({ length: 20 }, (_, n) => ({
          stamp: `20261119${String(100000 + n)}`,
          number: `R/${n}`,
          files: [],
        }))
        for (const each of published) publish(idx, each, ["en"])
        // Twelve replies in a row, each over half the cap: more pages than
        // MAX_DAY_DISCLOSURES / PAGE_SIZE.
        for (const reply of idx.versions.en.slice(4, 16))
          reply.pengumuman.Padding = "x".repeat(MAX_PAGE_BYTES / 2 + 1)

        const result = yield* run()

        assert.deepStrictEqual(result.unlistedDays, [])
        assert.strictEqual(result.versionsAdded, published.length)
        assert.deepStrictEqual(
          (
            db.database
              .prepare("SELECT disclosure_key FROM disclosure_version")
              .all() as Array<{ disclosure_key: string }>
          )
            .map(({ disclosure_key }) => disclosure_key)
            .sort(),
          published.map(keyOf).sort()
        )
      }),
    { timeout: 60_000 }
  )

  it.effect(
    "leaves a day unlisted when one reply alone is over MAX_PAGE_BYTES, naming its language and index",
    () =>
      Effect.gen(function* () {
        const { idx, run } = world()
        for (let n = 0; n < 3; n++)
          publish(
            idx,
            {
              stamp: `20261119${String(100000 + n)}`,
              number: `R/${n}`,
              files: [],
            },
            ["en"]
          )
        idx.versions.en[1]!.pengumuman.Padding = "x".repeat(MAX_PAGE_BYTES)

        const result = yield* run()

        assert.deepStrictEqual(
          result.unlistedDays.map(({ day }) => day),
          [OLDER_DAY]
        )
        assert.strictEqual(
          result.unlistedDays[0]?.message,
          `IDX's disclosure of 2026-11-19 (en) at index 1 is over ${MAX_PAGE_BYTES} bytes`
        )
      }),
    { timeout: 60_000 }
  )

  it.effect(
    "leaves a day unlisted when IDX lists more than MAX_DAY_DISCLOSURES on it",
    () =>
      Effect.gen(function* () {
        const { idx, run } = world()
        for (let n = 0; n <= MAX_DAY_DISCLOSURES; n++)
          publish(
            idx,
            { stamp: "20261119100000", number: `M/${n}`, files: [] },
            ["id"]
          )

        const result = yield* run()

        assert.strictEqual(
          result.unlistedDays[0]?.message,
          `IDX lists more than ${MAX_DAY_DISCLOSURES} disclosures on 2026-11-19 (id), more than a disclosure run reads`
        )
      }),
    { timeout: 60_000 }
  )

  it.effect(
    "counts every version a day adds when its step is retried after indexing a page",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        for (let n = 0; n < PAGE_SIZE + 1; n++)
          publish(
            idx,
            { stamp: "20261125100000", number: `P/${n}`, files: [] },
            ["id"]
          )
        // The first page is indexed, then the second page's index write
        // fails once.
        let versionBatches = 0
        db.failBatch = (sql) =>
          sql.some((each) => each.includes("INTO disclosure_version")) &&
          ++versionBatches === 2

        const result = yield* run()

        assert.strictEqual(versionBatches > 2, true)
        assert.strictEqual(result.versionsAdded, PAGE_SIZE + 1)
      })
  )

  it.effect(
    "stores at most FILES_PER_RUN files a run, the longest keys and paths fitting its steps",
    () =>
      Effect.gen(function* () {
        const { idx, run } = world()
        // Each disclosure's key and its file's path at their longest.
        const number = "N".repeat(MAX_KEY_LENGTH - "20261125100000-".length - 5)
        for (let n = 0; n < FILES_PER_RUN + 1; n++) {
          const file = `${String(n).padStart(5, "0")}${"f".repeat(MAX_PATH_LENGTH - pathOf("").length - 5)}`
          publish(
            idx,
            {
              stamp: "20261125100000",
              number: `${number}${String(n).padStart(5, "0")}`,
              files: [file],
            },
            ["id"]
          )
        }

        const first = yield* run()

        assert.deepInclude(first, {
          outcome: "partial",
          attachmentsStored: FILES_PER_RUN,
          attachmentsWaiting: 1,
          notStored: [],
        })
        const second = yield* run()
        assert.deepInclude(second, {
          outcome: "complete",
          attachmentsStored: 1,
          attachmentsWaiting: 0,
        })
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "stores the 7 days first, then backfills from the day before them, newest day and disclosure first",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, run } = world()
        const later: Published = {
          stamp: "20261119150000",
          number: "094/KIC",
          files: ["c.pdf"],
        }
        const second: Published = {
          stamp: "20261118090000",
          number: "093/KIC",
          files: ["b.pdf"],
        }
        for (const published of [second, OLDER, later, NAV])
          publish(idx, published)

        const result = yield* run()

        assert.deepStrictEqual(result.backfillDays.slice(0, 2), [
          "2026-11-19",
          "2026-11-18",
        ])
        assert.isNotEmpty(keysOf(bucket, OLDER))
        assert.isNotEmpty(keysOf(bucket, second))
        // The 7 days' files first, then the newest older day's, its newest
        // disclosure's first.
        assert.deepStrictEqual(fileRequests(idx), [
          pathOf("nav.pdf"),
          pathOf("nav_lamp1.pdf"),
          pathOf("c.pdf"),
          pathOf("a.pdf"),
          pathOf("b.pdf"),
        ])
        assert.deepInclude(result, { outcome: "complete", versionsAdded: 8 })
      })
  )

  it.effect(
    "never lists a complete day again, and takes up the next incomplete one",
    () =>
      Effect.gen(function* () {
        const { idx, run } = world()
        publish(idx, OLDER)

        const first = yield* run()
        assert.strictEqual(first.backfillDays.at(-1), "2026-10-20")
        idx.requests.length = 0

        const second = yield* run()

        assert.strictEqual(second.backfillDays[0], "2026-10-19")
        assert.deepStrictEqual(
          listedDates(idx).filter((day) => day < "20261120"),
          second.backfillDays.map((day) => day.replaceAll("-", ""))
        )
      })
  )

  it.effect(
    "takes up the days earlier runs left waiting, newest first, before listing a newer day",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        for (const day of ["2023-07-03", "2024-01-02"]) {
          const file = `w${day}.pdf`
          db.database
            .prepare(
              "INSERT INTO disclosure_day (day, listed_at) VALUES (?, ?)"
            )
            .run(day, `${day}T20:00:00.000Z`)
          db.database
            .prepare(
              "INSERT INTO disclosure_attachment (disclosure_key, path, day, object_key) " +
                "VALUES (?, ?, ?, ?)"
            )
            .run(
              `${day.replaceAll("-", "")}090000-W/1`,
              pathOf(file),
              day,
              `w/${day}`
            )
          idx.files.set(pathOf(file), { body: bodyOf(pathOf(file)) })
        }

        const result = yield* run()

        assert.deepStrictEqual(result.backfillDays.slice(0, 3), [
          "2024-01-02",
          "2023-07-03",
          OLDER_DAY,
        ])
        assert.deepStrictEqual(fileRequests(idx), [
          pathOf("w2024-01-02.pdf"),
          pathOf("w2023-07-03.pdf"),
        ])
        assert.notInclude(listedDates(idx), "20240102")
        assert.notInclude(listedDates(idx), "20230703")
      })
  )

  it.effect(
    "lists and stores the newest older days while 40 begun days' files keep failing",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        const failing = daysFrom("2023-07-03", 40)
        for (const day of failing) seedWaiting(db, day, 1, FAILED_AT)
        publish(idx, OLDER)

        const result = yield* run()

        // The begun days are tried again, and the walk still lists its 31.
        assert.deepStrictEqual(result.backfillDays.slice(0, 41), [
          ...[...failing].reverse().map((day) => WibDate.make(day)),
          OLDER_DAY,
        ])
        assert.strictEqual(fileRequests(idx).length, 41)
        assert.strictEqual(
          listedDates(idx).filter((day) => day < "20261120").length,
          31
        )
        assert.deepInclude(result, {
          outcome: "partial",
          attachmentsStored: 1,
          attachmentsWaiting: 40,
        })
      })
  )

  it.effect(
    "spends at most RETRIES_PER_RUN of its budget on older days' files that failed before",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        // More failing files than a run's whole budget, on one day and on
        // days of their own, and a begun day older than them all.
        seedWaiting(db, "2024-06-01", FILES_PER_RUN + 1, FAILED_AT)
        for (const day of daysFrom("2023-09-01", 40))
          seedWaiting(db, day, 1, FAILED_AT)
        seedWaiting(db, "2023-07-03", 3, null)
        publish(idx, OLDER)

        const result = yield* run()

        assert.deepStrictEqual(result.backfillDays.slice(0, 3), [
          WibDate.make("2024-06-01"),
          FIRST_DISCLOSURE_DAY,
          OLDER_DAY,
        ])
        assert.deepInclude(result, { attachmentsStored: 1 })
        assert.strictEqual(
          fileRequests(idx).filter((path) => path.includes("w2024")).length,
          RETRIES_PER_RUN
        )
        assert.strictEqual(fileRequests(idx).length, RETRIES_PER_RUN + 4)
        // Days whose files it has no retries left for aren't taken up.
        assert.notInclude(result.backfillDays, WibDate.make("2023-09-01"))
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "leaves the rest of its budget to new files when every retry is spent",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        seedWaiting(db, "2024-06-01", RETRIES_PER_RUN + 1, FAILED_AT)
        for (let n = 0; n < FILES_PER_RUN; n++)
          publish(
            idx,
            { stamp: "20261119100000", number: `D/${n}`, files: [`d${n}.pdf`] },
            ["id"]
          )

        const result = yield* run()

        assert.deepStrictEqual(result.backfillDays, [
          WibDate.make("2024-06-01"),
          OLDER_DAY,
        ])
        assert.deepInclude(result, {
          attachmentsStored: FILES_PER_RUN - RETRIES_PER_RUN,
          attachmentsWaiting: 1 + 2 * RETRIES_PER_RUN,
        })
        assert.strictEqual(fileRequests(idx).length, FILES_PER_RUN)
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "gives the files whose storing failed a share of their own, as large, and new files theirs",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        seedWaiting(db, "2024-06-01", RETRIES_PER_RUN + 1, FAILED_AT)
        seedWaiting(db, "2024-05-31", RETRIES_PER_RUN + 10, null)
        // One of them failed to be downloaded too: it counts once, as a
        // storing that failed.
        const storing = db.database.prepare(
          "UPDATE disclosure_attachment SET storage_first_failed_at = ?, " +
            "storage_error = 'The bucket refused it' WHERE day = '2024-05-31'"
        )
        storing.run(FAILED_AT)
        db.database
          .prepare(
            "UPDATE disclosure_attachment SET first_failed_at = ?, " +
              "last_error = 'IDX answered 404' WHERE day = '2024-05-31' AND path = ?"
          )
          .run(FAILED_AT, pathOf("w2024-05-31-0.pdf"))
        publish(idx, OLDER)

        const result = yield* run()

        assert.deepStrictEqual(result.backfillDays.slice(0, 3), [
          WibDate.make("2024-06-01"),
          WibDate.make("2024-05-31"),
          OLDER_DAY,
        ])
        const tried = (day: string) =>
          fileRequests(idx).filter((path) => path.includes(`w${day}`)).length
        assert.strictEqual(tried("2024-06-01"), RETRIES_PER_RUN)
        assert.strictEqual(tried("2024-05-31"), RETRIES_PER_RUN)
        assert.deepInclude(result, { attachmentsStored: 1 })
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "tries the files the bucket refused after the others, so they hold up no new file's step",
    () =>
      Effect.gen(function* () {
        const { idx, db, bucket, run } = world()
        // A refused file on every day of a month, among new ones.
        for (const day of daysFrom("2024-01-01", 30)) {
          seedWaiting(db, day, 25, null)
          db.database
            .prepare(
              "UPDATE disclosure_attachment SET storage_first_failed_at = ?, " +
                "storage_error = 'The bucket refused it' WHERE day = ? AND path = ?"
            )
            .run(FAILED_AT, day, pathOf(`w${day}-3.pdf`))
          for (let n = 0; n < 25; n++) {
            const path = pathOf(`w${day}-${n}.pdf`)
            idx.files.set(path, { body: bodyOf(path) })
          }
        }
        bucket.refusePut = (key) => key.endsWith("-3.pdf")

        const result = yield* run()

        // 24 steps of 25 new files each, and 4 of which 2 are of refused ones.
        assert.isAtLeast(result.attachmentsStored, 30 * 24 - 25)
        assert.strictEqual(result.outcome, "partial")
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "holds its steps and record within bounds when every day of the history waits for a file that failed",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        seedHistory(db, "2026-11-19")
        db.database
          .prepare("UPDATE disclosure_day SET complete_at = NULL")
          .run()
        db.database
          .prepare(
            "INSERT INTO disclosure_attachment (disclosure_key, path, day, " +
              "object_key, first_failed_at, last_error) " +
              "SELECT replace(day, '-', '') || '090000-W/1', '/StaticData/w', " +
              "day, 'w/' || day, ?, 'IDX answered 404' FROM disclosure_day"
          )
          .run(FAILED_AT)

        const result = yield* run()

        assert.strictEqual(result.backfillDays.length, RETRIES_PER_RUN)
        assert.strictEqual(fileRequests(idx).length, RETRIES_PER_RUN)
        assert.isBelow(JSON.stringify(result).length, 64 * 1024)
      }),
    { timeout: 60_000 }
  )

  it.effect(
    "ends partial when its budget runs out, and the next run resumes the day without listing it",
    () =>
      Effect.gen(function* () {
        const { idx, run } = world()
        for (let n = 0; n < FILES_PER_RUN + 1; n++)
          publish(
            idx,
            { stamp: "20261119100000", number: `D/${n}`, files: [`d${n}.pdf`] },
            ["id"]
          )

        const first = yield* run()

        assert.deepInclude(first, {
          outcome: "partial",
          attachmentsStored: FILES_PER_RUN,
          attachmentsWaiting: 1,
          notStored: [],
        })
        assert.deepStrictEqual(first.backfillDays, [OLDER_DAY])
        idx.requests.length = 0

        const second = yield* run()

        assert.deepInclude(second, {
          outcome: "complete",
          attachmentsStored: 1,
          attachmentsWaiting: 0,
        })
        assert.strictEqual(second.backfillDays[0], OLDER_DAY)
        assert.notInclude(listedDates(idx), "20261119")
        idx.requests.length = 0

        const third = yield* run()

        assert.strictEqual(third.backfillDays[0], "2026-10-18")
        assert.deepStrictEqual(fileRequests(idx), [])
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "backfills nothing while the 7 days fill the budget",
    () =>
      Effect.gen(function* () {
        const { idx, run } = world()
        publish(idx, OLDER)
        for (let n = 0; n < FILES_PER_RUN; n++)
          publish(
            idx,
            { stamp: "20261125100000", number: `R/${n}`, files: [`r${n}.pdf`] },
            ["id"]
          )

        const result = yield* run()

        assert.deepInclude(result, {
          outcome: "complete",
          attachmentsStored: FILES_PER_RUN,
        })
        assert.deepStrictEqual(result.backfillDays, [])
        assert.notInclude(listedDates(idx), "20261119")
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "takes up a day an earlier run left waiting before the newer days it hasn't listed, within its caps",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        seedHistory(db, "2026-11-16")
        // 15 November waits for 2,000 attachments: two runs' budget.
        db.database
          .prepare(
            "UPDATE disclosure_day SET complete_at = NULL WHERE day = '2026-11-15'"
          )
          .run()
        const insert = db.database.prepare(
          "INSERT INTO disclosure_attachment (disclosure_key, path, day, object_key) " +
            "VALUES ('20261115090000-W/1', ?, '2026-11-15', ?)"
        )
        for (let n = 0; n < 2 * FILES_PER_RUN; n++) {
          insert.run(pathOf(`w${n}.pdf`), `w/${n}`)
          idx.files.set(pathOf(`w${n}.pdf`), {
            body: bodyOf(pathOf(`w${n}.pdf`)),
          })
        }

        assert.deepStrictEqual(
          db.database
            .prepare(
              "SELECT (SELECT COUNT(*) FROM disclosure_version) AS versions, " +
                "(SELECT COUNT(*) FROM disclosure_attachment) AS attachments"
            )
            .get(),
          { versions: 538_000, attachments: 602_000 }
        )

        const result = yield* run()

        assert.deepStrictEqual(result.backfillDays, [
          WibDate.make("2026-11-15"),
        ])
        assert.deepInclude(result, {
          outcome: "partial",
          attachmentsStored: FILES_PER_RUN,
          attachmentsWaiting: FILES_PER_RUN,
        })
        // Neither the complete days, the day it resumed, nor the newer days
        // it never reached are listed.
        assert.deepStrictEqual(
          listedDates(idx).filter((day) => day < "20261120"),
          []
        )
      }),
    { timeout: 60_000 }
  )

  it.effect(
    "walks back no further than IDX's first disclosure day",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        seedHistory(db, "2026-11-19")
        db.database
          .prepare("DELETE FROM disclosure_day WHERE day <= '2023-07-04'")
          .run()

        const result = yield* run()

        assert.strictEqual(FIRST_DISCLOSURE_DAY, "2023-07-03")
        assert.deepStrictEqual(result.backfillDays, [
          WibDate.make("2023-07-04"),
          FIRST_DISCLOSURE_DAY,
        ])
        assert.deepStrictEqual(
          listedDates(idx).filter((day) => day < "20261120"),
          ["20230704", "20230703"]
        )
      }),
    { timeout: 60_000 }
  )

  it.effect(
    "lists again a day it listed only before the day ended, once it is backfilled",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, run } = world()
        // A run at 10:00 WIB on 19 November 2026 lists the day so far.
        yield* run(new Date("2026-11-19T03:00:00Z"))
        publish(idx, OLDER)

        // The next, long after.
        const later = yield* run()

        assert.strictEqual(later.backfillDays[0], OLDER_DAY)
        assert.isNotEmpty(keysOf(bucket, OLDER))
      })
  )

  it.effect("keys IDX's recorded disclosures by Id2 without the language", () =>
    Effect.gen(function* () {
      const { idx, bucket, run } = world()
      publishRecorded(idx)

      const result = yield* run()

      assert.deepInclude(result, {
        outcome: "complete",
        versionsAdded: 4,
        attachmentsStored: 6,
      })
      const key = encodeURIComponent("20261124230949-02894/FMS/OPS-BTIM/XI/26")
      assert.deepStrictEqual(
        json(bucket, `disclosures/${key}/en.json`),
        RECORDED.en[0]
      )
      assert.include(
        [...bucket.objects.keys()],
        `disclosures/${key}/files/StaticData/NewsAndAnnouncement/ANNOUNCEMENTSTOCK/From_EREP/202611/20261124_XPIN_E043_8373aead-8253-4c24-92de-b06baecb9c30_lamp2-20261124230953.pdf`
      )
    })
  )
})

// What the day of OLDER waits for, as an admin reads it.
const olderDay = (db: MemoryArchiveDb) =>
  disclosureDayDetail(OLDER_DAY, DateTime.makeUnsafe(NOW)).pipe(
    Effect.map(Option.getOrThrow),
    Effect.provide(db.layer)
  )

const REFUSED = "The bucket's put failed: R2 is unavailable"

describe("a disclosure run whose bucket refuses a file", () => {
  it.effect("records when that first happened and its last message", () =>
    Effect.gen(function* () {
      const { idx, bucket, db, run } = world()
      publish(idx, OLDER)
      bucket.refusePut = (key) => key.includes("/files/")

      const first = yield* run()
      assert.deepInclude(first, { outcome: "partial", attachmentsWaiting: 1 })
      yield* run(new Date(NOW.getTime() + 15 * 60_000))

      assert.deepStrictEqual((yield* olderDay(db)).waitingAttachments, [
        {
          disclosure: DisclosureKey.make(keyOf(OLDER)),
          path: pathOf("a.pdf"),
          firstFailedAt: null,
          lastError: null,
          storageFirstFailedAt: NOW.toISOString(),
          storageError: REFUSED,
        },
      ])
    })
  )

  it.effect("keeps trying it past 7 days, and never makes it unavailable", () =>
    Effect.gen(function* () {
      const { idx, bucket, db, run } = world()
      publish(idx, OLDER)
      bucket.refusePut = (key) => key.includes("/files/")
      yield* run()
      yield* run(new Date(NOW.getTime() + SEVEN_DAYS))
      idx.requests.length = 0

      yield* run(new Date(NOW.getTime() + 2 * SEVEN_DAYS))

      assert.include(fileRequests(idx), pathOf("a.pdf"))
      assert.deepInclude(yield* olderDay(db), { waiting: 1, unavailable: 0 })
    })
  )

  it.effect("clears it once a later run stores the file", () =>
    Effect.gen(function* () {
      const { idx, bucket, db, run } = world()
      publish(idx, OLDER)
      bucket.refusePut = (key) => key.includes("/files/")
      yield* run()
      bucket.refusePut = undefined

      const later = yield* run(new Date(NOW.getTime() + SEVEN_DAYS))

      assert.deepInclude(later, { attachmentsStored: 1, attachmentsWaiting: 0 })
      assert.deepInclude(yield* olderDay(db), { stored: 1, waiting: 0 })
      assert.deepStrictEqual(
        db.database
          .prepare(
            "SELECT storage_first_failed_at, storage_error FROM disclosure_attachment"
          )
          .all(),
        [{ storage_first_failed_at: null, storage_error: null }]
      )
    })
  )

  it.effect("leaves no failure when a retry of the step stores the file", () =>
    Effect.gen(function* () {
      const { idx, bucket, db, run } = world()
      publish(idx, OLDER)
      bucket.failPut = (key) => key.includes("/files/")

      const result = yield* run()

      assert.deepInclude(result, {
        attachmentsStored: 1,
        attachmentsWaiting: 0,
      })
      assert.deepStrictEqual(
        db.database
          .prepare(
            "SELECT storage_first_failed_at, storage_error FROM disclosure_attachment"
          )
          .all(),
        [{ storage_first_failed_at: null, storage_error: null }]
      )
    })
  )

  it.effect(
    "records each file of the step it couldn't store, and none it stored or couldn't download",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, db, run } = world()
        // In path order: one stored, one IDX doesn't serve, one refused.
        publish(idx, { ...OLDER, files: ["a.pdf", "b.pdf", "c.pdf"] })
        idx.files.set(pathOf("b.pdf"), { body: "", status: 503 })
        bucket.refusePut = (key) => key.endsWith("c.pdf")

        yield* run()

        const day = yield* olderDay(db)
        assert.deepInclude(day, { stored: 1, waiting: 2 })
        assert.sameDeepMembers(
          day.waitingAttachments.map(({ disclosure: _, ...row }) => row),
          [
            {
              path: pathOf("b.pdf"),
              firstFailedAt: NOW.toISOString(),
              lastError: "IDX answered 503",
              storageFirstFailedAt: null,
              storageError: null,
            },
            {
              path: pathOf("c.pdf"),
              firstFailedAt: null,
              lastError: null,
              storageFirstFailedAt: NOW.toISOString(),
              storageError: REFUSED,
            },
          ]
        )
      })
  )

  it.effect("keeps a download failure and a storage failure apart", () =>
    Effect.gen(function* () {
      const { idx, bucket, db, run } = world()
      publish(idx, OLDER)
      const at = (hours: number) =>
        new Date(NOW.getTime() + hours * 60 * 60_000)
      idx.files.set(pathOf("a.pdf"), { body: "", status: 503 })
      yield* run()
      idx.files.set(pathOf("a.pdf"), { body: bodyOf(pathOf("a.pdf")) })
      bucket.refusePut = (key) => key.includes("/files/")
      yield* run(at(1))
      idx.files.set(pathOf("a.pdf"), { body: "", status: 404 })
      yield* run(at(2))

      assert.deepInclude((yield* olderDay(db)).waitingAttachments[0], {
        firstFailedAt: NOW.toISOString(),
        lastError: "IDX answered 404",
        storageFirstFailedAt: at(1).toISOString(),
        storageError: REFUSED,
      })

      // Its downloads have failed for 7 days; the refusal between them
      // neither started that span nor broke it.
      yield* run(at(7 * 24))
      assert.deepInclude(yield* olderDay(db), { waiting: 0, unavailable: 1 })
    })
  )

  it.effect(
    "never counts a storage failure toward the 7 days of failed downloads",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, db, run } = world()
        publish(idx, OLDER)
        bucket.refusePut = (key) => key.includes("/files/")
        yield* run()
        idx.files.set(pathOf("a.pdf"), { body: "", status: 503 })

        yield* run(new Date(NOW.getTime() + SEVEN_DAYS))

        assert.deepInclude(yield* olderDay(db), { waiting: 1, unavailable: 0 })
      })
  )

  it.effect(
    "records the files a failed step never reached, with the step's message",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, db, run } = world()
        // The first two are refused at once, so none after them is tried.
        publish(idx, { ...OLDER, files: ["a.pdf", "b.pdf", "c.pdf"] })
        bucket.refusePut = (key) => key.includes("/files/")

        yield* run()

        const { waitingAttachments } = yield* olderDay(db)
        assert.lengthOf(waitingAttachments, 3)
        for (const row of waitingAttachments) {
          assert.strictEqual(row.storageFirstFailedAt, NOW.toISOString())
          assert.isNotEmpty(row.storageError)
        }
      })
  )

  it.effect("records a file it stored and couldn't index", () =>
    Effect.gen(function* () {
      const { idx, db, run } = world()
      publish(idx, OLDER)
      db.failBatch = (sql) => sql.some((each) => each.includes("SET stored_at"))

      const first = yield* run()

      assert.deepInclude(first, { outcome: "partial", attachmentsWaiting: 1 })
      const [waiting] = (yield* olderDay(db)).waitingAttachments
      assert.strictEqual(waiting?.storageFirstFailedAt, NOW.toISOString())
      assert.match(waiting?.storageError ?? "", /\S/)
    })
  )

  it.effect("ends the run as usual when the failure can't be recorded", () =>
    Effect.gen(function* () {
      const { idx, bucket, db, run } = world()
      publish(idx, OLDER)
      bucket.refusePut = (key) => key.includes("/files/")
      db.failBatch = (sql) =>
        sql.some((each) => each.includes("SET storage_first_failed_at"))

      assert.deepInclude(yield* run(), {
        outcome: "partial",
        attachmentsWaiting: 1,
      })
    })
  )
})

// The SHA-256 of `body`'s UTF-8 bytes, by Node's hash of the whole.
const sha256Of = (body: string) =>
  createHash("sha256").update(new TextEncoder().encode(body)).digest("hex")

describe("a disclosure attachment's file", () => {
  it.effect(
    "is stored once at its SHA-256 first, then its path holds an empty pointer that names it",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, db, run } = world()
        publish(idx, OLDER)

        yield* run(new Date("2026-11-19T03:00:00Z"))

        const body = bodyOf(pathOf("a.pdf"))
        const blob = `blobs/${sha256Of(body)}`
        const pointer = `${encoded(OLDER)}/files${pathOf("a.pdf")}`
        assert.strictEqual(bucket.objects.get(blob)?.body, body)
        assert.deepInclude(bucket.objects.get(pointer), {
          body: "",
          customMetadata: {
            sha256: sha256Of(body),
            bytes: String(body.length),
          },
        })
        assert.isBelow(bucket.puts.indexOf(blob), bucket.puts.indexOf(pointer))
        assert.deepStrictEqual(
          db.database
            .prepare("SELECT object_key, bytes FROM disclosure_attachment")
            .all(),
          [{ object_key: blob, bytes: body.length }]
        )
      })
  )

  it.effect(
    "is stored once when two paths, or two disclosures, list the same bytes",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, db, run } = world()
        const again: Published = {
          ...OLDER,
          number: `${OLDER.number}A`,
          files: ["b.pdf"],
        }
        publish(idx, { ...OLDER, files: ["a.pdf", "a-copy.pdf"] })
        publish(idx, again)
        for (const file of ["a.pdf", "a-copy.pdf", "b.pdf"])
          idx.files.set(pathOf(file), { body: "%PDF-1.4 the same" })

        yield* run(new Date("2026-11-19T03:00:00Z"))

        const blob = `blobs/${sha256Of("%PDF-1.4 the same")}`
        assert.deepStrictEqual(
          [...bucket.objects.keys()].filter((key) => key.startsWith("blobs/")),
          [blob]
        )
        const pointers = [...bucket.objects].filter(([key]) =>
          key.includes("/files/")
        )
        assert.strictEqual(pointers.length, 3)
        for (const [key, object] of pointers) {
          assert.strictEqual(object.body, "", key)
          assert.strictEqual(bucket.fileAt(key)?.body, "%PDF-1.4 the same")
        }
        assert.deepStrictEqual(
          db.database
            .prepare("SELECT DISTINCT object_key FROM disclosure_attachment")
            .all(),
          [{ object_key: blob }]
        )
      })
  )

  it.effect(
    "already held at its path as a whole copy, from before pointers, is indexed as that copy and not downloaded",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, db, run } = world()
        publish(idx, OLDER)
        const copy = `${encoded(OLDER)}/files${pathOf("a.pdf")}`
        bucket.objects.set(copy, {
          body: "held",
          contentType: "application/pdf",
          customMetadata: {},
        })

        yield* run(new Date("2026-11-19T03:00:00Z"))

        assert.deepStrictEqual(filesOf(idx), [])
        assert.strictEqual(bucket.objects.get(copy)?.body, "held")
        assert.deepStrictEqual(
          db.database
            .prepare("SELECT object_key, bytes FROM disclosure_attachment")
            .all(),
          [{ object_key: copy, bytes: 4 }]
        )
      })
  )

  it.effect(
    "already pointed to at its path is indexed as the blob, and not downloaded",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, db, run } = world()
        publish(idx, OLDER)
        const pointer = `${encoded(OLDER)}/files${pathOf("a.pdf")}`
        bucket.objects.set(pointer, {
          body: "",
          contentType: "application/pdf",
          customMetadata: { sha256: "ab".repeat(32), bytes: "12" },
        })

        yield* run(new Date("2026-11-19T03:00:00Z"))

        assert.deepStrictEqual(filesOf(idx), [])
        assert.deepStrictEqual(
          db.database
            .prepare("SELECT object_key, bytes FROM disclosure_attachment")
            .all(),
          [{ object_key: `blobs/${"ab".repeat(32)}`, bytes: 12 }]
        )
      })
  )
})

// A disclosure of OLDER_DAY by its Id2 that IDX lists on 2026-11-18, as it
// lists ITMA's 20260407173907-01/CS/ITMA/IV/2026 on 2026-04-03 alone.
const LISTED_ELSEWHERE: Published = {
  stamp: "20261119173907",
  number: "01/CS/ITMA/IV/2026",
  files: ["late.pdf"],
}

const LISTED_ON = WibDate.make("2026-11-18")

// LISTED_ELSEWHERE's reply in `language`, listed on LISTED_ON, and its file served.
const publishElsewhere = (idx: FakeIdx, language: "id" | "en") => {
  const reply = replyOf(LISTED_ELSEWHERE, language)
  idx.versions[language].push({
    ...reply,
    pengumuman: {
      ...reply.pengumuman,
      TglPengumuman: `${LISTED_ON}T00:04:36`,
    },
  })
  idx.files.set(pathOf("late.pdf"), { body: bodyOf(pathOf("late.pdf")) })
}

const COMPLETE_AT = "2026-11-21T03:00:00.000Z"

// Records OLDER_DAY listed whole and complete, as a run before did.
const seedOlderComplete = (db: MemoryArchiveDb) =>
  db.database
    .prepare(
      "INSERT INTO disclosure_day (day, listed_at, complete_at) VALUES (?, ?, ?)"
    )
    .run(OLDER_DAY, `${OLDER_DAY}T20:00:00.000Z`, COMPLETE_AT)

describe("a disclosure IDX lists on a day its Id2 doesn't name", () => {
  it.effect(
    "reopens its complete day, which the next run takes up and completes again",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        seedOlderComplete(db)
        publishElsewhere(idx, "id")

        const first = yield* run()

        assert.include(first.backfillDays, LISTED_ON)
        assert.notInclude(first.backfillDays, OLDER_DAY)
        assert.isNull((yield* olderDay(db)).completeAt)
        idx.requests.length = 0

        const second = yield* run()

        assert.strictEqual(second.backfillDays[0], OLDER_DAY)
        assert.notInclude(listedDates(idx), "20261119")
        assert.deepStrictEqual(fileRequests(idx), [pathOf("late.pdf")])
        const completeAt = (yield* olderDay(db)).completeAt
        assert.isNotNull(completeAt)
        assert.notStrictEqual(completeAt, COMPLETE_AT)
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "leaves its complete day complete when listing it again finds each of its attachments stored",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        seedOlderComplete(db)
        db.database
          .prepare(
            "INSERT INTO disclosure_attachment " +
              "(disclosure_key, path, day, object_key, stored_at, bytes) " +
              "VALUES (?, ?, ?, ?, ?, 12)"
          )
          .run(
            keyOf(LISTED_ELSEWHERE),
            pathOf("late.pdf"),
            OLDER_DAY,
            `blobs/${"cd".repeat(32)}`,
            COMPLETE_AT
          )
        db.database
          .prepare(
            "INSERT INTO disclosure_version " +
              "(disclosure_key, language, day, object_key, stored_at) " +
              "VALUES (?, 'en', ?, ?, ?)"
          )
          .run(
            keyOf(LISTED_ELSEWHERE),
            OLDER_DAY,
            `${encoded(LISTED_ELSEWHERE)}/en.json`,
            COMPLETE_AT
          )
        publishElsewhere(idx, "en")

        const result = yield* run()

        assert.include(result.backfillDays, LISTED_ON)
        assert.strictEqual((yield* olderDay(db)).completeAt, COMPLETE_AT)
        assert.deepStrictEqual(fileRequests(idx), [])
      }),
    { timeout: 30_000 }
  )
})
