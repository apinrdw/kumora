import { createHash } from "node:crypto"
import { assert, describe, it } from "@effect/vitest"
import { WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { FIELDS_PER_RUN } from "@/server/disclosures/archive-run"
import { registerReports } from "@/server/disclosures/disclosure-index"
import { DisclosureKey, Revision } from "@/server/disclosures/key"

import { plain } from "../../plain.ts"
import {
  bodyOf,
  keyOf,
  pathOf,
  publish,
  type Published,
  replyOf,
} from "./fake-idx.ts"
import { world } from "./world.ts"

const TITLE = "Laporan Bulanan Registrasi Pemegang Efek"

const reportsWorld = () => {
  const { idx, bucket, db, run } = world()
  const reports = (from = "2026-04-01", through = "2026-11-30") =>
    registerReports(WibDate.make(from), WibDate.make(through)).pipe(
      Effect.map(plain),
      Effect.provide(db.layer)
    )
  // What the index holds of each Indonesian version, by disclosure key.
  const versions = () =>
    db.database
      .prepare(
        "SELECT disclosure_key, stock_code, title, form_id, fields, " +
          "fields_error FROM disclosure_version WHERE language = 'id' " +
          "ORDER BY disclosure_key"
      )
      .all() as ReadonlyArray<Record<string, unknown>>
  const version = (published: Published) =>
    versions().find(
      ({ disclosure_key }) => disclosure_key === keyOf(published)
    ) ?? {}
  // Whether each attachment is the main one, by path.
  const mains = (published: Published) =>
    Object.fromEntries(
      db.database
        .prepare(
          "SELECT path, is_main FROM disclosure_attachment " +
            "WHERE disclosure_key = ?"
        )
        .all(keyOf(published))
        .map(({ path, is_main }) => [path, is_main])
    )
  // The index as a run before the fields left it.
  const forgetFields = () => {
    db.database.exec(
      "UPDATE disclosure_version SET stock_code = NULL, title = NULL, " +
        "form_id = NULL, fields = NULL, fields_error = NULL, category = NULL, " +
        "category_rules = 0; " +
        "UPDATE disclosure_attachment SET is_main = NULL"
    )
  }
  return {
    idx,
    bucket,
    db,
    run,
    reports,
    versions,
    version,
    mains,
    forgetFields,
  }
}

const REPORT: Published = {
  stamp: "20261110101500",
  number: "E009/BBCA/XI/26",
  files: ["lbre.pdf", "lbre_lamp1.pdf"],
  title: TITLE,
}

const CORRECTION: Published = {
  stamp: "20261112091500",
  number: "E009/BBCA/XI/26-K",
  files: ["lbre_k.pdf"],
  title: `${TITLE} (KOREKSI)`,
}

const OTHER: Published = {
  stamp: "20261110111500",
  number: "PE/1",
  files: ["pe.pdf"],
  title: "Laporan Hasil Public Expose - Tahunan",
  stock: "ASII",
}

// `body`, when set, is the file IDX served in place of bodyOf's.
const listed = (published: Published, body?: string) => ({
  disclosure: DisclosureKey.make(keyOf(published)),
  day: WibDate.make(
    `${published.stamp.slice(0, 4)}-${published.stamp.slice(4, 6)}-${published.stamp.slice(6, 8)}`
  ),
  stockCode: published.stock ?? "BBCA",
  title: published.title ?? "",
  category: "register-report",
  revision: Revision.make(1),
  path: pathOf(published.files[0] ?? ""),
  // The blob of the file IDX served, by its SHA-256.
  objectKey: `blobs/${createHash("sha256")
    .update(
      new TextEncoder().encode(body ?? bodyOf(pathOf(published.files[0] ?? "")))
    )
    .digest("hex")}`,
})

describe("the disclosure index's register reports", () => {
  it.effect(
    "names each version's stock, title and form, and its main attachment, as a run stores it",
    () =>
      Effect.gen(function* () {
        const { idx, run, version, mains } = reportsWorld()
        publish(idx, REPORT)

        yield* run()

        assert.deepStrictEqual(version(REPORT), {
          disclosure_key: keyOf(REPORT),
          stock_code: "BBCA",
          title: TITLE,
          form_id: "10000",
          fields: "read",
          fields_error: null,
        })
        assert.deepStrictEqual(mains(REPORT), {
          [pathOf("lbre.pdf")]: 1,
          [pathOf("lbre_lamp1.pdf")]: 0,
        })
      })
  )

  it.effect(
    "lists stored main attachments titled as a register report, corrections included, by publish day",
    () =>
      Effect.gen(function* () {
        const { idx, run, reports } = reportsWorld()
        const early: Published = {
          ...REPORT,
          stamp: "20261109101500",
          number: "E009/AADI",
          files: ["aadi.pdf"],
          stock: "AADI",
        }
        const unstored: Published = {
          ...REPORT,
          stamp: "20261113101500",
          number: "E009/BREN",
          files: ["bren.pdf"],
          stock: "BREN",
        }
        for (const published of [CORRECTION, REPORT, OTHER, early, unstored])
          publish(idx, published)
        idx.files.set(pathOf("bren.pdf"), { body: "", status: 404 })

        yield* run()

        assert.deepStrictEqual(yield* reports(), [
          listed(early),
          listed(REPORT),
          listed(CORRECTION),
        ])
        assert.deepStrictEqual(yield* reports("2026-11-10", "2026-11-11"), [
          listed(REPORT),
        ])

        idx.files.set(pathOf("bren.pdf"), { body: "%PDF" })
        yield* run()

        assert.deepStrictEqual(yield* reports(), [
          listed(early),
          listed(REPORT),
          listed(CORRECTION),
          listed(unstored, "%PDF"),
        ])
      })
  )

  it.effect(
    "takes the main attachment from the Indonesian version, whichever version it stored first",
    () =>
      Effect.gen(function* () {
        const { idx, run, reports, mains } = reportsWorld()
        publish(idx, { ...REPORT, stamp: "20261124101500" }, ["en"])
        idx.versions.en.splice(
          0,
          1,
          replyOf(
            {
              ...REPORT,
              stamp: "20261124101500",
              files: ["lbre_en.pdf", "lbre.pdf"],
            },
            "en"
          )
        )
        const report = { ...REPORT, stamp: "20261124101500" }
        idx.files.set(pathOf("lbre_en.pdf"), { body: "%PDF" })
        yield* run()
        assert.deepStrictEqual(yield* reports(), [])

        idx.versions.id.push(replyOf(report, "id"))
        yield* run()

        assert.deepStrictEqual(yield* reports(), [listed(report)])
        assert.deepStrictEqual(mains(report), {
          [pathOf("lbre.pdf")]: 1,
          [pathOf("lbre_lamp1.pdf")]: 0,
          [pathOf("lbre_en.pdf")]: null,
        })
      })
  )
})

// Versions of 24 November, all register reports of one attachment.
const many = (count: number): ReadonlyArray<Published> =>
  Array.from({ length: count }, (_, n) => ({
    stamp: "20261124101500",
    number: `R/${String(n).padStart(4, "0")}`,
    files: [`r${n}.pdf`],
    title: TITLE,
  }))

describe("the backfill of versions stored without fields", () => {
  it.effect(
    "fills versions of every day back to the first from the stored versions, never from IDX",
    () =>
      Effect.gen(function* () {
        const { idx, run, reports, mains, version, forgetFields } =
          reportsWorld()
        // IDX's first disclosure day, as a run of 5 July 2023 lists it.
        const first = { ...REPORT, stamp: "20230703090000", number: "F/1" }
        publish(idx, first)
        yield* run(new Date("2023-07-05T03:00:00Z"))
        // 31 March and 1 April 2026, as days a run of 5 April lists.
        const march = { ...REPORT, stamp: "20260331235959", number: "M/1" }
        const april = { ...REPORT, stamp: "20260401000000", number: "A/1" }
        for (const published of [march, april]) publish(idx, published)
        yield* run(new Date("2026-04-05T03:00:00Z"))
        publish(idx, REPORT)
        publish(idx, CORRECTION)
        yield* run()
        forgetFields()
        assert.deepStrictEqual(yield* reports("2026-01-01"), [])

        // IDX now titles them otherwise: only the stored versions say what
        // they were.
        idx.versions.id.splice(
          0,
          idx.versions.id.length,
          ...[first, march, april, REPORT, CORRECTION].map((published) =>
            replyOf({ ...published, title: "Lain" }, "id")
          )
        )
        idx.requests.length = 0
        idx.listingResponse = () => new Response("", { status: 500 })
        const result = yield* Effect.exit(run())

        // IDX is down, so the run itself fails: the backfill doesn't ask it.
        assert.strictEqual(result._tag, "Failure")
        assert.deepStrictEqual(yield* reports("2026-01-01"), [
          listed(march),
          listed(april),
          listed(REPORT),
          listed(CORRECTION),
        ])
        assert.strictEqual(version(REPORT)["form_id"], "10000")
        assert.deepStrictEqual(mains(REPORT), {
          [pathOf("lbre.pdf")]: 1,
          [pathOf("lbre_lamp1.pdf")]: 0,
        })
        for (const published of [first, march])
          assert.deepInclude(version(published), {
            title: TITLE,
            form_id: "10000",
            fields: "read",
          })
      })
  )

  it.effect(
    "fills at most FIELDS_PER_RUN versions a run, and the next run goes on",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, run, reports, forgetFields } = reportsWorld()
        for (const published of many(FIELDS_PER_RUN + 3))
          publish(idx, published, ["id"])
        yield* run()
        forgetFields()

        // Each run's record says how many it filled.
        assert.strictEqual((yield* run()).fieldsFilled, FIELDS_PER_RUN)
        assert.strictEqual((yield* reports()).length, FIELDS_PER_RUN)

        bucket.gets.length = 0
        assert.strictEqual((yield* run()).fieldsFilled, 3)
        assert.strictEqual((yield* reports()).length, FIELDS_PER_RUN + 3)
        // It reads only those left.
        assert.strictEqual(bucket.gets.length, 3)

        bucket.gets.length = 0
        yield* run()
        assert.deepStrictEqual(bucket.gets, [])
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "fills the newest day first, ticket #1101",
    () =>
      Effect.gen(function* () {
        const { idx, run, version, forgetFields } = reportsWorld()
        // 23 November, a day older than the run's FIELDS_PER_RUN of 24th.
        const older = { ...REPORT, stamp: "20261123101500", number: "O/1" }
        publish(idx, older, ["id"])
        const newer = many(FIELDS_PER_RUN)
        for (const published of newer) publish(idx, published, ["id"])
        yield* run()
        forgetFields()

        yield* run()
        assert.deepInclude(version(newer[0] ?? REPORT), { fields: "read" })
        assert.isNull(version(older)["fields"])

        yield* run()
        assert.deepInclude(version(older), { fields: "read" })
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "keeps the fields of days stored after it, as they are stored",
    () =>
      Effect.gen(function* () {
        const { idx, run, reports, forgetFields } = reportsWorld()
        publish(idx, CORRECTION)
        yield* run()
        forgetFields()
        // The walk reaches April only now.
        const april = { ...REPORT, stamp: "20260410101500", number: "A/1" }
        publish(idx, april)
        yield* run(new Date("2026-04-20T03:00:00Z"))

        assert.deepStrictEqual(yield* reports(), [
          listed(april),
          listed(CORRECTION),
        ])
      })
  )

  it.effect(
    "records a stored version whose fields can't be read, and fills the rest",
    () =>
      Effect.gen(function* () {
        const { idx, bucket, run, reports, version, forgetFields } =
          reportsWorld()
        const broken = { ...REPORT, number: "B/1" }
        const missing = { ...REPORT, number: "B/2" }
        for (const published of [broken, missing, REPORT])
          publish(idx, published)
        yield* run()
        forgetFields()
        const objectKey = (published: Published) =>
          `disclosures/${encodeURIComponent(keyOf(published))}/id.json`
        bucket.objects.set(objectKey(broken), {
          body: "<!DOCTYPE html>",
          contentType: "application/json",
          customMetadata: {},
        })
        bucket.objects.delete(objectKey(missing))

        const result = yield* run()

        assert.strictEqual(result.outcome, "complete")
        for (const published of [broken, missing]) {
          assert.deepInclude(version(published), {
            title: null,
            fields: "unreadable",
          })
          assert.isNotEmpty(version(published)["fields_error"])
        }
        assert.deepStrictEqual(yield* reports(), [listed(REPORT)])
        bucket.gets.length = 0
        yield* run()
        assert.deepStrictEqual(bucket.gets, [])
      })
  )

  it.effect("fills a version as large as a listing page", () =>
    Effect.gen(function* () {
      const { idx, run, reports, forgetFields } = reportsWorld()
      const large: Published = {
        ...REPORT,
        files: Array.from({ length: 40 }, (_, n) => `large${n}.pdf`),
      }
      publish(idx, large, ["id"])
      idx.versions.id.forEach((reply) => {
        reply.pengumuman["PerihalPengumuman"] = "x".repeat(7 * 1024 * 1024)
      })
      yield* run()
      forgetFields()

      yield* run()

      assert.deepStrictEqual(yield* reports(), [listed(large)])
    })
  )

  it.effect("fills the rest when one version's read fails", () =>
    Effect.gen(function* () {
      const { idx, bucket, run, reports, forgetFields } = reportsWorld()
      const failing = { ...REPORT, number: "F/1" }
      for (const published of [failing, REPORT]) publish(idx, published)
      yield* run()
      forgetFields()
      bucket.failGet = (key) => key.includes(encodeURIComponent("F/1"))

      const result = yield* run()

      assert.strictEqual(result.outcome, "complete")
      assert.strictEqual(result.fieldsFilled, 1)
      assert.deepStrictEqual(yield* reports(), [listed(REPORT)])

      bucket.failGet = undefined
      yield* run()
      assert.deepStrictEqual(yield* reports(), [
        listed(REPORT),
        listed(failing),
      ])
    })
  )

  it.effect("leaves a version for the next run when a store is down", () =>
    Effect.gen(function* () {
      const { idx, db, run, reports, forgetFields } = reportsWorld()
      publish(idx, REPORT)
      yield* run()
      forgetFields()
      db.failBatch = (sql) =>
        sql.some((each) => each.includes("UPDATE disclosure_version"))

      const result = yield* run()

      assert.strictEqual(result.outcome, "complete")
      assert.deepStrictEqual(yield* reports(), [])

      db.failBatch = undefined
      yield* run()
      assert.deepStrictEqual(yield* reports(), [listed(REPORT)])
    })
  )
})

describe("a listed version whose fields can't be read", () => {
  it.effect("is stored and recorded as such, and the run goes on", () =>
    Effect.gen(function* () {
      const { idx, run, reports, version, mains } = reportsWorld()
      const untitled = { ...REPORT, number: "U/1" }
      const long = { ...REPORT, number: "U/2", title: "x".repeat(64 * 1024) }
      const odd = { ...REPORT, number: "U/3", files: ["odd.pdf"] }
      for (const published of [untitled, long, odd, REPORT])
        publish(idx, published)
      idx.versions.id.forEach((reply) => {
        if (reply.pengumuman.Id2?.includes("U/1"))
          delete reply.pengumuman["JudulPengumuman"]
        if (reply.pengumuman.Id2?.includes("U/3"))
          reply.attachments.forEach((attachment) => {
            attachment["IsAttachment"] = "yes"
          })
      })

      const result = yield* run()

      assert.deepInclude(result, {
        outcome: "complete",
        versionsAdded: 8,
        entriesSkipped: 0,
      })
      for (const published of [untitled, long, odd]) {
        assert.deepInclude(version(published), {
          stock_code: null,
          title: null,
          form_id: null,
          fields: "unreadable",
        })
        assert.isNotEmpty(version(published)["fields_error"])
      }
      assert.deepStrictEqual(mains(odd), { [pathOf("odd.pdf")]: null })
      assert.deepStrictEqual(yield* reports(), [listed(REPORT)])
    })
  )

  it.effect("isn't one that names no stock or form", () =>
    Effect.gen(function* () {
      const { idx, run, version } = reportsWorld()
      const unnamed = { ...OTHER, stock: "" }
      publish(idx, unnamed)
      idx.versions.id.forEach((reply) => {
        reply.pengumuman["Form_Id"] = null
      })

      yield* run()

      assert.deepInclude(version(unnamed), {
        stock_code: null,
        title: OTHER.title,
        form_id: null,
        fields: "read",
      })
    })
  )
})
