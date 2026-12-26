// A disclosure version's revisions (GLOSSARY.md): a later listing of a held
// version whose title or attachment paths differ from its current
// revision's is stored next to the earlier ones, and nothing stored
// changes. Spec apinrdw/kumora#1144.
import { assert, describe, it } from "@effect/vitest"
import { WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { CATEGORY_RULES } from "@/server/disclosures/disclosure-category"
import { MAX_RECHECK_DAYS } from "@/server/disclosures/archive-run"
import {
  mainAttachmentsOf,
  storedAttachmentsOf,
} from "@/server/disclosures/disclosure-index"
import { DisclosureKey } from "@/server/disclosures/key"

import type { MemoryArchiveDb } from "../archive/memory-archive-db.ts"
import type { MemoryBucket } from "../archive/memory-bucket.ts"
import {
  bodyOf,
  type FakeIdx,
  fileRequests,
  keyOf,
  pathOf,
  publish,
  type Published,
  replyOf,
} from "./fake-idx.ts"
import { NOW, world } from "./world.ts"

const PENG: Published = {
  stamp: "20261124230949",
  number: "Peng-P-01209/BEI.PP1/11-2026",
  files: ["peng.pdf", "peng_lamp1.pdf"],
  title: "Pengumuman Bursa",
}

// PENG as IDX re-lists it overnight: every file under a new path.
const RELISTED: Published = {
  ...PENG,
  files: ["peng_r.pdf", "peng_lamp1_r.pdf"],
}

const SEVEN_DAYS = 7 * 24 * 60 * 60_000

const encoded = (published: Published) =>
  `disclosures/${encodeURIComponent(keyOf(published))}`

const json = (bucket: MemoryBucket, key: string) =>
  JSON.parse(bucket.objects.get(key)?.body ?? "null")

// Lists `published` in place of the replies IDX listed of its key, in
// `languages`, and serves its files with the bytes of `sameAs`'s, when set.
const relist = (
  idx: FakeIdx,
  published: Published,
  languages: ReadonlyArray<"id" | "en"> = ["id", "en"],
  sameAs?: Published
) => {
  for (const language of languages) {
    const at = idx.versions[language].findIndex(({ pengumuman }) =>
      pengumuman.Id2?.startsWith(keyOf(published))
    )
    idx.versions[language].splice(at, 1, replyOf(published, language))
  }
  for (const [index, file] of published.files.entries())
    idx.files.set(pathOf(file), {
      body: bodyOf(pathOf(sameAs?.files[index] ?? file)),
    })
}

const versionOf = (
  db: MemoryArchiveDb,
  published: Published,
  language: "id" | "en"
) =>
  db.database
    .prepare(
      "SELECT revision, object_key, title, paths, category, category_rules " +
        "FROM disclosure_version WHERE disclosure_key = ? AND language = ?"
    )
    .get(keyOf(published), language) as
    | {
        revision: number
        object_key: string
        title: string | null
        paths: string | null
        category: string | null
        category_rules: number
      }
    | undefined

const revisionsOf = (db: MemoryArchiveDb, published: Published) =>
  db.database
    .prepare(
      "SELECT language, revision, object_key, paths FROM disclosure_revision " +
        "WHERE disclosure_key = ? ORDER BY language, revision"
    )
    .all(keyOf(published))

const attachmentsOf = (db: MemoryArchiveDb, published: Published) =>
  db.database
    .prepare(
      "SELECT path, stored_at IS NOT NULL AS stored, object_key " +
        "FROM disclosure_attachment WHERE disclosure_key = ? ORDER BY path"
    )
    .all(keyOf(published)) as Array<{
    path: string
    stored: number
    object_key: string
  }>

const LATER = new Date(NOW.getTime() + 15 * 60_000)
const LATER_STILL = new Date(NOW.getTime() + 30 * 60_000)

describe("a held disclosure version IDX lists again", () => {
  it.effect(
    "with other attachment paths is stored as revision 2, and revision 1 stays as it was",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, db, run } = world()
        publish(idx, PENG)
        yield* run()
        const firstFiles = attachmentsOf(db, PENG)
        relist(idx, RELISTED)
        idx.requests.length = 0

        const result = yield* run(LATER)

        assert.deepStrictEqual(
          json(bucket, `${encoded(PENG)}/id.json`),
          replyOf(PENG, "id")
        )
        assert.deepStrictEqual(
          json(bucket, `${encoded(PENG)}/id.r2.json`),
          replyOf(RELISTED, "id")
        )
        assert.deepStrictEqual(
          json(bucket, `${encoded(PENG)}/en.r2.json`),
          replyOf(RELISTED, "en")
        )
        assert.deepInclude(versionOf(db, PENG, "id"), {
          revision: 2,
          object_key: `${encoded(PENG)}/id.r2.json`,
          paths: JSON.stringify(
            [pathOf("peng_lamp1_r.pdf"), pathOf("peng_r.pdf")].sort()
          ),
        })
        assert.deepStrictEqual(revisionsOf(db, PENG), [
          {
            language: "en",
            revision: 1,
            object_key: `${encoded(PENG)}/en.json`,
            paths: JSON.stringify(
              [pathOf("peng.pdf"), pathOf("peng_lamp1.pdf")].sort()
            ),
          },
          {
            language: "id",
            revision: 1,
            object_key: `${encoded(PENG)}/id.json`,
            paths: JSON.stringify(
              [pathOf("peng.pdf"), pathOf("peng_lamp1.pdf")].sort()
            ),
          },
        ])
        // Revision 1's attachments as they were, and the new paths stored.
        const files = attachmentsOf(db, PENG)
        for (const first of firstFiles) assert.deepInclude(files, first)
        assert.deepStrictEqual(fileRequests(idx).sort(), [
          pathOf("peng_lamp1_r.pdf"),
          pathOf("peng_r.pdf"),
        ])
        assert.deepInclude(result, {
          outcome: "complete",
          versionsAdded: 0,
          revisionsAdded: 2,
          attachmentsStored: 2,
        })
      })
  )

  it.effect("with only another title gets a new revision", () =>
    Effect.gen(function* () {
      const { idx, db, run } = world()
      publish(idx, PENG)
      yield* run()
      relist(idx, { ...PENG, title: "Pengumuman Bursa (A)" }, ["id"])

      const result = yield* run(LATER)

      assert.deepInclude(versionOf(db, PENG, "id"), {
        revision: 2,
        title: "Pengumuman Bursa (A)",
      })
      assert.strictEqual(versionOf(db, PENG, "en")?.revision, 1)
      assert.deepInclude(result, { revisionsAdded: 1, attachmentsStored: 0 })
    })
  )

  it.effect(
    "with only another CreatedDate, stock code or file name gets none",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, db, run } = world()
        publish(idx, PENG)
        yield* run()
        for (const language of ["id", "en"] as const) {
          const reply = replyOf(PENG, language)
          idx.versions[language].splice(0, 1, {
            pengumuman: {
              ...reply.pengumuman,
              CreatedDate: "2026-11-25T00:00:12",
              Kode_Emiten: "BBRI",
            },
            attachments: reply.attachments.map((attachment) => ({
              ...attachment,
              OriginalFilename: "renamed.pdf",
              FullSavePath: `${String(attachment.FullSavePath)}`,
            })),
          })
        }
        const puts = bucket.puts.length

        const result = yield* run(LATER)

        assert.strictEqual(versionOf(db, PENG, "id")?.revision, 1)
        assert.deepStrictEqual(revisionsOf(db, PENG), [])
        assert.strictEqual(bucket.puts.length, puts)
        assert.deepInclude(result, { revisionsAdded: 0 })
      })
  )

  it.effect("twice, or by a step retried, stores one new revision", () =>
    Effect.gen(function* () {
      const { idx, bucket, db, run } = world()
      publish(idx, PENG)
      yield* run()
      relist(idx, RELISTED, ["id"])
      // The new revision's object is written, then its index fails once.
      db.failBatch = (sql) => {
        if (!sql.some((each) => each.includes("INTO disclosure_revision")))
          return false
        db.failBatch = undefined
        return true
      }

      const first = yield* run(LATER)
      const second = yield* run(LATER_STILL)

      assert.strictEqual(versionOf(db, PENG, "id")?.revision, 2)
      assert.strictEqual(revisionsOf(db, PENG).length, 1)
      assert.notInclude(
        [...bucket.objects.keys()],
        `${encoded(PENG)}/id.r3.json`
      )
      assert.strictEqual(first.revisionsAdded, 1)
      assert.strictEqual(second.revisionsAdded, 0)
    })
  )

  it.effect(
    "listed differently under two days makes one revision, however many runs list both",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        publish(idx, PENG)
        // IDX lists the key under 25 November too, with other files
        // (ADR 0136).
        for (const language of ["id", "en"] as const) {
          const reply = replyOf(RELISTED, language)
          idx.versions[language].push({
            ...reply,
            pengumuman: {
              ...reply.pengumuman,
              TglPengumuman: "2026-11-25T09:00:00",
            },
          })
        }
        for (const file of RELISTED.files)
          idx.files.set(pathOf(file), { body: bodyOf(pathOf(file)) })

        const first = yield* run()
        const second = yield* run(LATER)
        const third = yield* run(LATER_STILL)

        assert.deepInclude(first, { revisionsAdded: 2 })
        assert.deepInclude(second, { revisionsAdded: 0 })
        assert.deepInclude(third, { revisionsAdded: 0 })
        assert.strictEqual(versionOf(db, PENG, "id")?.revision, 2)
        assert.strictEqual(versionOf(db, PENG, "en")?.revision, 2)
      }),
    { timeout: 30_000 }
  )

  it.effect("listed twice in one listing stores one new revision", () =>
    Effect.gen(function* () {
      const { idx, db, run } = world()
      publish(idx, PENG, ["id"])
      yield* run()
      relist(idx, RELISTED, ["id"])
      idx.versions.id.push(replyOf(RELISTED, "id"))

      const result = yield* run(LATER)

      assert.strictEqual(versionOf(db, PENG, "id")?.revision, 2)
      assert.strictEqual(result.revisionsAdded, 1)
    })
  )

  it.effect("with another title moves its category as the rules decide", () =>
    Effect.gen(function* () {
      const { idx, db, run } = world()
      publish(idx, PENG)
      yield* run()
      assert.notStrictEqual(
        versionOf(db, PENG, "id")?.category,
        "register-report"
      )
      relist(
        idx,
        { ...PENG, title: "Laporan Bulanan Registrasi Pemegang Efek" },
        ["id"]
      )

      yield* run(LATER)
      // To be decided again, by the next run's categories step.
      assert.isBelow(
        versionOf(db, PENG, "id")?.category_rules ?? 0,
        CATEGORY_RULES
      )
      yield* run(LATER_STILL)

      assert.deepInclude(versionOf(db, PENG, "id"), {
        category: "register-report",
        category_rules: CATEGORY_RULES,
      })
    })
  )

  it.effect(
    "stored before revisions is compared with its stored reply, which makes no revision when it matches",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, db, run } = world()
        publish(idx, PENG)
        yield* run()
        // As every version stored before revisions: no digest, no paths.
        db.database
          .prepare("UPDATE disclosure_version SET digest = NULL, paths = NULL")
          .run()
        const puts = bucket.puts.length

        const same = yield* run(LATER)

        assert.strictEqual(same.revisionsAdded, 0)
        assert.strictEqual(bucket.puts.length, puts)
        assert.isNotNull(versionOf(db, PENG, "id")?.paths)

        db.database
          .prepare("UPDATE disclosure_version SET digest = NULL, paths = NULL")
          .run()
        relist(idx, RELISTED, ["en"])
        const changed = yield* run(LATER_STILL)

        assert.strictEqual(changed.revisionsAdded, 1)
        assert.strictEqual(versionOf(db, PENG, "en")?.revision, 2)
      })
  )

  it.effect(
    "on a day other than its key's is compared by its key, and reopens its complete day",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        const older: Published = {
          stamp: "20261119173907",
          number: "01/CS/ITMA/XI/2026",
          files: ["late.pdf"],
        }
        publish(idx, older)
        yield* run()
        const completeAt = () =>
          (
            db.database
              .prepare(
                "SELECT complete_at FROM disclosure_day WHERE day = '2026-11-19'"
              )
              .get() as { complete_at: string | null }
          ).complete_at
        const first = completeAt()
        assert.isNotNull(first)
        // IDX lists it again under 20 November, a recent day, with a new
        // file.
        const moved = { ...older, files: ["late.pdf", "late_2.pdf"] }
        for (const language of ["id", "en"] as const) {
          const reply = replyOf(moved, language)
          idx.versions[language].splice(0, 1, {
            ...reply,
            pengumuman: {
              ...reply.pengumuman,
              TglPengumuman: "2026-11-20T00:04:36",
            },
          })
        }
        idx.files.set(pathOf("late_2.pdf"), {
          body: bodyOf(pathOf("late_2.pdf")),
        })
        idx.requests.length = 0

        const result = yield* run(LATER)

        assert.deepInclude(result, { revisionsAdded: 2, versionsAdded: 0 })
        assert.strictEqual(versionOf(db, older, "id")?.revision, 2)
        // Its day reopened, its backfill stored the new file, and it is
        // complete again.
        assert.include(result.backfillDays, WibDate.make("2026-11-19"))
        assert.deepStrictEqual(fileRequests(idx), [pathOf("late_2.pdf")])
        assert.isNotNull(completeAt())
        assert.notStrictEqual(completeAt(), first)
      }),
    { timeout: 30_000 }
  )
})

// The main file and the stored files of PENG's current revisions, as the
// parse runs read them.
const currentFiles = (db: MemoryArchiveDb) =>
  Effect.gen(function* () {
    const key = DisclosureKey.make(keyOf(PENG))
    const main = yield* mainAttachmentsOf([key])
    const stored = yield* storedAttachmentsOf([key])
    return {
      main: main.map(({ path }) => path),
      stored: stored.map(({ path }) => path),
    }
  }).pipe(Effect.provide(db.layer))

const isMainOf = (db: MemoryArchiveDb, file: string) =>
  db.database
    .prepare(
      "SELECT is_main FROM disclosure_attachment " +
        "WHERE disclosure_key = ? AND path = ?"
    )
    .get(keyOf(PENG), pathOf(file))

describe("a revised disclosure's current files", () => {
  it.effect(
    "are the Indonesian revision's while its English version's paths are unread, and the superseded main file is no longer main",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        publish(idx, PENG)
        yield* run()
        // An English version stored before revisions, which IDX no longer
        // lists: its paths stay unread.
        db.database
          .prepare(
            "UPDATE disclosure_version SET paths = NULL, digest = NULL " +
              "WHERE language = 'en'"
          )
          .run()
        idx.versions.en.length = 0
        relist(idx, RELISTED, ["id"])

        yield* run(LATER)

        assert.deepStrictEqual(yield* currentFiles(db), {
          main: [pathOf("peng_r.pdf")],
          stored: [pathOf("peng_r.pdf"), pathOf("peng_lamp1_r.pdf")],
        })
        assert.deepStrictEqual(isMainOf(db, "peng.pdf"), { is_main: 0 })
      })
  )

  it.effect(
    "keep a superseded main file its English version still lists, but not as the main one",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        publish(idx, PENG)
        yield* run()
        relist(idx, RELISTED, ["id"])

        yield* run(LATER)

        assert.deepStrictEqual(yield* currentFiles(db), {
          main: [pathOf("peng_r.pdf")],
          stored: [
            pathOf("peng_r.pdf"),
            pathOf("peng.pdf"),
            pathOf("peng_lamp1.pdf"),
            pathOf("peng_lamp1_r.pdf"),
          ],
        })
      })
  )
})

describe("a superseded revision's waiting attachment", () => {
  it.effect("is still tried, and settles as found", () =>
    Effect.gen(function* () {
      const { idx, db, run } = world()
      publish(idx, PENG)
      idx.files.set(pathOf("peng_lamp1.pdf"), { body: "", status: 503 })
      yield* run()
      relist(idx, RELISTED, ["id", "en"], PENG)
      yield* run(LATER)
      idx.files.set(pathOf("peng_lamp1.pdf"), {
        body: bodyOf(pathOf("peng_lamp1.pdf")),
      })
      idx.requests.length = 0

      yield* run(LATER_STILL)

      assert.include(fileRequests(idx), pathOf("peng_lamp1.pdf"))
      assert.isTrue(attachmentsOf(db, PENG).every(({ stored }) => stored === 1))
    })
  )

  it.effect("settles as not found, then unavailable after 7 days", () =>
    Effect.gen(function* () {
      const { idx, db, run } = world()
      publish(idx, PENG)
      idx.files.set(pathOf("peng_lamp1.pdf"), { body: "", status: 404 })
      yield* run()
      relist(idx, RELISTED)
      yield* run(LATER)

      yield* run(new Date(NOW.getTime() + SEVEN_DAYS))

      assert.deepStrictEqual(
        db.database
          .prepare(
            "SELECT last_status, unavailable_at IS NOT NULL AS unavailable " +
              "FROM disclosure_attachment WHERE path = ?"
          )
          .get(pathOf("peng_lamp1.pdf")),
        { last_status: 404, unavailable: 1 }
      )
    })
  )
})

// `day` complete, as a run before revisions left it: never checked for
// them.
const seedCheckedBefore = (db: MemoryArchiveDb, day: string) => {
  db.database
    .prepare(
      "INSERT INTO disclosure_day (day, listed_at, complete_at) VALUES (?, ?, ?) " +
        "ON CONFLICT (day) DO UPDATE SET complete_at = excluded.complete_at, " +
        "revisions_checked_at = NULL"
    )
    .run(day, `${day}T20:00:00.000Z`, `${day}T21:00:00.000Z`)
}

describe("an older complete day", () => {
  it.effect(
    "from 2026-04-01 on is listed once more for revisions, newest first, a bounded number a run, then never again",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        const days = [
          "2026-03-31",
          "2026-04-01",
          "2026-04-02",
          "2026-06-15",
          "2026-11-18",
          "2026-11-19",
        ]
        for (const day of days) seedCheckedBefore(db, day)
        const seeded = new Set(days.map((day) => day.replaceAll("-", "")))
        const listed = () => [
          ...new Set(
            idx.requests
              .map((url) => new URL(url))
              .filter((url) => url.pathname.endsWith("/GetAnnouncement"))
              .map((url) => url.searchParams.get("dateFrom") ?? "")
              .filter((date) => seeded.has(date))
          ),
        ]

        yield* run()
        const firstRun = listed()
        idx.requests.length = 0
        yield* run(LATER)
        const secondRun = listed()
        idx.requests.length = 0
        yield* run(LATER_STILL)

        const checkedDays = days
          .slice(1)
          .reverse()
          .map((day) => day.replaceAll("-", ""))
        assert.deepStrictEqual(firstRun, checkedDays.slice(0, MAX_RECHECK_DAYS))
        assert.deepStrictEqual(
          secondRun,
          checkedDays.slice(MAX_RECHECK_DAYS, 2 * MAX_RECHECK_DAYS)
        )
        assert.deepStrictEqual(listed(), [])
        assert.deepStrictEqual(
          db.database
            .prepare(
              "SELECT day FROM disclosure_day " +
                "WHERE revisions_checked_at IS NULL ORDER BY day"
            )
            .all(),
          [{ day: "2026-03-31" }]
        )
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "listed again stores the revisions found, and leaves its run complete",
    () =>
      Effect.gen(function* () {
        const { idx, db, run } = world()
        const june: Published = {
          stamp: "20260615090000",
          number: "Peng-JTO-00076/BEI.PP1/06-2026",
          files: ["jto.pdf"],
          title: "Pengumuman Bursa",
        }
        publish(idx, june)
        yield* run(new Date("2026-06-15T03:00:00Z"))
        seedCheckedBefore(db, "2026-06-15")
        relist(idx, { ...june, files: ["jto_r.pdf"] }, ["id", "en"], june)

        const result = yield* run()

        assert.strictEqual(versionOf(db, june, "id")?.revision, 2)
        assert.deepInclude(result, {
          revisionsAdded: 2,
          entriesSkipped: 0,
          unlistedDays: [],
        })
        assert.notInclude(result.backfillDays, WibDate.make("2026-06-15"))
      }),
    { timeout: 30_000 }
  )
})
