import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { createHash } from "node:crypto"

import { RunId } from "@/server/archive/run"
import {
  ATTACHMENTS_PER_STEP,
  attachmentMigrationRun,
} from "@/server/attachment-migration/migration-run"

import { localSteps } from "../archive/local-steps.ts"
import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBucket } from "../archive/memory-bucket.ts"

const DAY = "2026-11-19"

const sha256Of = (body: string) =>
  createHash("sha256").update(new TextEncoder().encode(body)).digest("hex")

// An archive stored before pointers: each attachment a whole copy at its
// own key, its row stored and naming that key.
const archive = () => {
  const bucket = memoryBucket()
  const db = memoryArchiveDb()
  const insert = db.database.prepare(
    "INSERT INTO disclosure_attachment " +
      "(disclosure_key, path, day, object_key, stored_at, bytes) " +
      "VALUES (?, ?, ?, ?, ?, ?)"
  )
  // A copy of `body` at disclosure `disclosure`'s `path`; its key.
  const copy = (disclosure: string, path: string, body: string) => {
    const key = `disclosures/${encodeURIComponent(disclosure)}/files${path}`
    bucket.objects.set(key, {
      body,
      contentType: "application/pdf",
      customMetadata: {},
    })
    insert.run(disclosure, path, DAY, key, `${DAY}T03:00:00.000Z`, body.length)
    return key
  }
  let runs = 0
  const steps: Array<string> = []
  const inProcess = localSteps(Layer.mergeAll(bucket.layer, db.layer))
  const migrate = Effect.suspend(() =>
    attachmentMigrationRun(
      {
        do: (name, effect) => {
          steps.push(name)
          return inProcess.do(name, effect)
        },
      },
      {
        id: RunId.make(`admin-${runs++}`),
        trigger: "admin",
        startedAt: new Date("2026-12-19T03:00:00Z"),
      }
    )
  )
  const rows = () =>
    db.database
      .prepare(
        "SELECT disclosure_key AS disclosure, path, object_key AS objectKey, " +
          "bytes FROM disclosure_attachment ORDER BY disclosure_key, path"
      )
      .all() as unknown as ReadonlyArray<{
      disclosure: string
      path: string
      objectKey: string
      bytes: number
    }>
  const attachmentKeys = () =>
    [...bucket.objects.keys()].filter((key) => key.includes("/files/"))
  const blobKeys = () =>
    [...bucket.objects.keys()].filter((key) => key.startsWith("blobs/"))
  return { bucket, db, copy, migrate, steps, rows, attachmentKeys, blobKeys }
}

type Archive = ReturnType<typeof archive>

// What must hold whenever a run stops: each attachment's file is there with
// the bytes it was stored with, through its pointer or as its copy, and no
// pointer is without its blob.
const nothingLost = (
  { bucket, attachmentKeys }: Archive,
  bodies: ReadonlyMap<string, string>
) => {
  for (const key of attachmentKeys()) {
    const sha256 = bucket.objects.get(key)?.customMetadata["sha256"]
    if (sha256 !== undefined)
      assert.isTrue(bucket.objects.has(`blobs/${sha256}`), `${key}'s blob`)
    assert.strictEqual(bucket.fileAt(key)?.body, bodies.get(key), key)
  }
}

// Every attachment is a pointer, every row names its pointer's blob, and no
// two blobs hold the same bytes.
const allMoved = (w: Archive) => {
  for (const key of w.attachmentKeys()) {
    const object = w.bucket.objects.get(key)
    assert.strictEqual(object?.body, "", key)
    assert.isDefined(object?.customMetadata["sha256"], key)
  }
  for (const row of w.rows()) {
    const key = `disclosures/${encodeURIComponent(row.disclosure)}/files${row.path}`
    assert.strictEqual(
      row.objectKey,
      `blobs/${w.bucket.objects.get(key)?.customMetadata["sha256"]}`
    )
    assert.strictEqual(row.bytes, w.bucket.fileAt(key)?.bytes?.length)
  }
  const contents = w.blobKeys().map((key) => w.bucket.objects.get(key)?.body)
  assert.strictEqual(new Set(contents).size, contents.length)
}

describe("an attachment migration run", () => {
  it.effect(
    "moves every stored attachment onto its blob, and the same bytes onto one",
    () =>
      Effect.gen(function* () {
        const w = archive()
        const bodies = new Map([
          [w.copy("20261119090000-A/1", "/a.pdf", "%PDF a"), "%PDF a"],
          [w.copy("20261119090000-A/1", "/a-copy.pdf", "%PDF a"), "%PDF a"],
          [w.copy("20261119100000-A/1A", "/b.pdf", "%PDF a"), "%PDF a"],
          [w.copy("20261119110000-B/2", "/c.pdf", "%PDF c"), "%PDF c"],
        ])

        const result = yield* w.migrate

        assert.deepInclude(result, {
          outcome: "complete",
          attachmentsMoved: 4,
          attachmentsFailed: 0,
          more: false,
        })
        assert.deepStrictEqual(
          w.blobKeys().sort(),
          [`blobs/${sha256Of("%PDF a")}`, `blobs/${sha256Of("%PDF c")}`].sort()
        )
        allMoved(w)
        nothingLost(w, bodies)
        // The blob keeps the copy's content type.
        assert.strictEqual(
          w.bucket.objects.get(`blobs/${sha256Of("%PDF c")}`)?.contentType,
          "application/pdf"
        )
        // A second run finds nothing to move.
        assert.deepInclude(yield* w.migrate, {
          outcome: "complete",
          attachmentsMoved: 0,
        })
      })
  )

  it.effect("writes the blob, then the pointer, then the index row", () =>
    Effect.gen(function* () {
      const w = archive()
      const key = w.copy("20261119090000-A/1", "/a.pdf", "%PDF a")
      // Each write as it is asked for.
      const order: Array<string> = []
      w.bucket.refusePut = (put) => {
        order.push(put)
        return false
      }
      w.db.failBatch = (sql) => {
        if (sql.some((each) => each.includes("SET object_key")))
          order.push("index")
        return false
      }

      yield* w.migrate

      assert.deepStrictEqual(order, [
        `blobs/${sha256Of("%PDF a")}`,
        key,
        "index",
      ])
    })
  )

  it.effect(
    "takes its pages a step at a time, each after the last one's end",
    () =>
      Effect.gen(function* () {
        const w = archive()
        const count = 2 * ATTACHMENTS_PER_STEP + 3
        for (let n = 0; n < count; n++)
          w.copy(
            `20261119090000-A/${String(n).padStart(3, "0")}`,
            "/a.pdf",
            `%PDF ${n}`
          )

        const result = yield* w.migrate

        assert.deepInclude(result, {
          outcome: "complete",
          attachmentsMoved: count,
        })
        assert.deepStrictEqual(w.steps, [
          "plan",
          "move:1",
          "move:2",
          "move:3",
          "summary",
        ])
        allMoved(w)
      })
  )

  it.effect(
    "reads each page from the index of unmoved attachments alone, never the stored ones",
    () =>
      Effect.gen(function* () {
        const w = archive()
        w.copy("20261119090000-A/1", "/a.pdf", "%PDF a")

        yield* w.migrate

        const pages = w.db.statements.filter(({ sql }) =>
          sql.includes("NOT LIKE 'blobs/%'")
        )
        assert.isNotEmpty(pages)
        for (const { sql, params } of pages)
          assert.include(
            w.db.database
              .prepare(`EXPLAIN QUERY PLAN ${sql}`)
              .all(...(params as Array<string | number>))
              .map(({ detail }) => String(detail))
              .join("\n"),
            "USING INDEX disclosure_attachment_unmoved"
          )
      })
  )

  it.effect(
    "records an attachment whose key holds no object as a failure, and moves the rest",
    () =>
      Effect.gen(function* () {
        const w = archive()
        const gone = w.copy("20261119090000-A/1", "/gone.pdf", "%PDF g")
        w.copy("20261119090000-A/1", "/here.pdf", "%PDF h")
        w.bucket.objects.delete(gone)

        const result = yield* w.migrate

        assert.deepInclude(result, {
          outcome: "partial",
          attachmentsMoved: 1,
          attachmentsFailed: 1,
          more: false,
        })
        assert.deepStrictEqual(
          result.failures.map(({ disclosure, path, message }) => [
            String(disclosure),
            path,
            message,
          ]),
          [
            [
              "20261119090000-A/1",
              "/gone.pdf",
              "The bucket has no object at its key",
            ],
          ]
        )
        // Its row still names its key: nothing is guessed.
        assert.deepInclude(w.rows()[0], { path: "/gone.pdf", objectKey: gone })
        assert.isFalse(w.bucket.objects.has(gone))
      })
  )

  it.effect(
    "only indexes an attachment whose key already holds its pointer",
    () =>
      Effect.gen(function* () {
        const w = archive()
        const key = w.copy("20261119090000-A/1", "/a.pdf", "%PDF a")
        const blob = `blobs/${sha256Of("%PDF a")}`
        w.bucket.objects.set(blob, {
          body: "%PDF a",
          contentType: "application/pdf",
          customMetadata: {},
        })
        w.bucket.objects.set(key, {
          body: "",
          contentType: "application/pdf",
          customMetadata: { sha256: sha256Of("%PDF a"), bytes: "6" },
        })

        assert.deepInclude(yield* w.migrate, { attachmentsMoved: 1 })
        assert.deepStrictEqual(w.bucket.puts, [])
        assert.deepInclude(w.rows()[0], { objectKey: blob, bytes: 6 })
      })
  )

  // Each of its writes refused, or ArchiveDb gone for a whole run, stops the
  // attachment where a Worker cut off there would leave it.
  for (const [write, cut] of [
    [
      "its blob",
      (w: Archive) => {
        w.bucket.refusePut = (key) => key.startsWith("blobs/")
      },
    ],
    [
      "its pointer",
      (w: Archive) => {
        w.bucket.refusePut = (key) => key.includes("/files/")
      },
    ],
    [
      "its index row",
      (w: Archive) => {
        w.db.failBatch = (sql) =>
          sql.some((each) => each.includes("SET object_key"))
      },
    ],
  ] as const)
    it.effect(
      `cut off at ${write} and started again loses no file and leaves no pointer without its blob`,
      () =>
        Effect.gen(function* () {
          const w = archive()
          const bodies = new Map([
            [w.copy("20261119090000-A/1", "/a.pdf", "%PDF a"), "%PDF a"],
            [w.copy("20261119090000-A/1", "/b.pdf", "%PDF a"), "%PDF a"],
            [w.copy("20261119100000-B/2", "/c.pdf", "%PDF c"), "%PDF c"],
          ])
          cut(w)

          const cutOff = yield* w.migrate

          assert.strictEqual(cutOff.outcome, "partial")
          nothingLost(w, bodies)
          w.bucket.refusePut = undefined
          w.db.failBatch = undefined

          assert.deepInclude(yield* w.migrate, {
            outcome: "complete",
            attachmentsFailed: 0,
          })
          allMoved(w)
          nothingLost(w, bodies)
        })
    )
})
