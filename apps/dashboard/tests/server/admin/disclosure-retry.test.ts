import { assert, describe, it } from "@effect/vitest"
import { WibDate } from "@workspace/relay"
import { Conflict, Unauthorized, WorkerEnv } from "@workspace/server"
import { Effect, Layer } from "effect"
import { HttpClient } from "effect/http"
import { TestClock } from "effect/testing"

import {
  retryUnavailableAttachment,
  type RetryOutcome,
  type UnavailableAttachmentRef,
} from "@/server/admin/disclosure-retry"
import {
  disclosureArchivePage,
  runDisclosuresNow,
} from "@/server/admin/disclosures"
import type { Mail } from "@/server/auth/mailer"
import { RunId } from "@/server/archive/run"
import { ArchiveWorkflow } from "@/server/archive/workflow"
import { disclosureRun } from "@/server/disclosures/archive-run"
import { DisclosureKey } from "@/server/disclosures/key"
import {
  type FileOutcome,
  storeAttachment,
} from "@/server/disclosures/store-attachment"
import { OwnershipChangeParseWorkflow } from "@/server/ownership-changes/runs"
import { RegisterReportParseWorkflow } from "@/server/register-reports/runs"
import { AttachmentMigrationWorkflow } from "@/server/attachment-migration/runs"

import { fakeWorkflow } from "../archive/fake-workflow.ts"
import { localSteps } from "../archive/local-steps.ts"
import {
  memoryArchiveDb,
  type MemoryArchiveDb,
} from "../archive/memory-archive-db.ts"
import { type MemoryBucket, memoryBucket } from "../archive/memory-bucket.ts"
import {
  ADMIN_EMAIL,
  cookiesFrom,
  linkIn,
  post,
  seam,
  send,
} from "../auth/seam.ts"
import {
  bodyOf,
  type FakeIdx,
  fakeIdx,
  fileRequests,
  keyOf,
  pathOf,
  publish,
  type Published,
} from "../disclosures/fake-idx.ts"

const HOUR = 60 * 60_000
const DAY = 24 * HOUR

// 10:00 WIB on 26 November 2026, a run's start, and the instant a week
// later at which a run records what still fails unavailable.
const FIRST_FAILED = Date.parse("2026-11-26T03:00:00.000Z")
const UNAVAILABLE = FIRST_FAILED + 7 * DAY
const RETRIED = UNAVAILABLE + 2 * DAY

const iso = (at: number) => new Date(at).toISOString()

const PUBLISHED: Published = {
  stamp: "20261126081455",
  number: "092/KIC-CS/XI/2026",
  files: ["gone.pdf", "here.pdf"],
}

const GONE: UnavailableAttachmentRef = {
  disclosure: DisclosureKey.make(keyOf(PUBLISHED)),
  path: pathOf("gone.pdf"),
}

const OBJECT = `disclosures/${encodeURIComponent(GONE.disclosure)}/files${GONE.path}`

const headers = (cookie?: string) =>
  new Headers(cookie === undefined ? {} : { cookie })

const signIn = Effect.fnUntraced(function* (
  mails: ReadonlyArray<Mail>,
  email: string
) {
  yield* post("/sign-up/email", {
    email,
    password: "correct horse",
    name: "Adi",
    callbackURL: "/",
  })
  return headers(cookiesFrom(yield* send(linkIn(mails.at(-1)))))
})

// An archive in which runs recorded GONE unavailable: IDX lists it and
// answers 404 for it. `signedIn` is at RETRIED.
const archive = () => {
  const auth = seam()
  const db = memoryArchiveDb()
  const workflow = fakeWorkflow()
  const bucket = memoryBucket()
  const idx = fakeIdx()
  publish(idx, PUBLISHED)
  idx.files.set(GONE.path, { body: "", status: 404 })
  const run = (at: number) =>
    TestClock.setTime(at).pipe(
      Effect.andThen(
        disclosureRun(
          localSteps(Layer.mergeAll(idx.layer, bucket.layer, db.layer)),
          {
            id: RunId.make(`cron-${at}`),
            trigger: "cron",
            startedAt: new Date(at),
          }
        )
      )
    )
  return {
    idx,
    db,
    bucket,
    workflow,
    run,
    signedIn: Effect.gen(function* () {
      yield* run(FIRST_FAILED)
      yield* run(UNAVAILABLE)
      yield* TestClock.setTime(RETRIED)
      idx.requests.length = 0
      bucket.puts.length = 0
      return yield* signIn(auth.mails, ADMIN_EMAIL)
    }),
    mails: auth.mails,
    layer: Layer.mergeAll(
      auth.layer,
      Layer.succeed(WorkerEnv)({
        STAGE_KIND: "preview",
      } as unknown as WorkerEnv["Service"]),
      bucket.layer,
      db.layer,
      workflow.layer,
      Layer.effect(
        RegisterReportParseWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(fakeWorkflow().layer)),
      Layer.effect(
        OwnershipChangeParseWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(fakeWorkflow().layer)),
      Layer.effect(
        AttachmentMigrationWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(fakeWorkflow().layer)),
      idx.layer
    ),
  }
}

// What the admin page lists as unavailable.
const listed = (admin: Headers) =>
  Effect.map(disclosureArchivePage(admin), (page) => page.unavailable)

// IDX as `idx`, where `other` runs to its end once the first request goes
// out and before it is answered: what another writer of the same file does
// while this one downloads it.
const beside = (idx: FakeIdx, other: Effect.Effect<void, unknown>) => {
  let ran = false
  return Layer.effect(
    HttpClient.HttpClient,
    Effect.map(HttpClient.HttpClient, (client) =>
      HttpClient.tapRequest(client, () =>
        Effect.suspend(() => {
          if (ran) return Effect.void
          ran = true
          return Effect.orDie(other)
        })
      )
    )
  ).pipe(Layer.provide(idx.layer))
}

// GONE's row in the index.
const indexed = (db: MemoryArchiveDb) => ({
  ...db.database
    .prepare(
      "SELECT stored_at, bytes, last_error, unavailable_at " +
        "FROM disclosure_attachment WHERE disclosure_key = ? AND path = ?"
    )
    .get(GONE.disclosure, GONE.path),
})

const FIRST_COPY = "the first copy"

// The pointers written, in order: a blob of other bytes may be written
// beside them, and is never read.
const pointerPuts = ({ puts }: MemoryBucket) =>
  puts.filter((key) => !key.startsWith("blobs/"))

// GONE's row once the first copy was stored at RETRIED.
const FIRST_STORED = {
  stored_at: iso(RETRIED),
  bytes: FIRST_COPY.length,
  last_error: null,
  unavailable_at: null,
}

describe("trying an unavailable attachment again", () => {
  it.effect("stores a file IDX serves again, and no longer lists it", () => {
    const { layer, signedIn, idx, bucket } = archive()
    return Effect.gen(function* () {
      const admin = yield* signedIn
      assert.strictEqual((yield* listed(admin)).total, 1)
      idx.files.set(GONE.path, { body: bodyOf(GONE.path) })

      const outcome = yield* retryUnavailableAttachment(admin, GONE)

      assert.deepStrictEqual(outcome, { stored: true })
      assert.deepStrictEqual(idx.requests, [`https://www.idx.id${GONE.path}`])
      assert.strictEqual(bucket.fileAt(OBJECT)?.body, bodyOf(GONE.path))
      assert.deepStrictEqual(yield* listed(admin), {
        total: 0,
        newly: 0,
        attachments: [],
      })
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "keeps a file it couldn't download unavailable since the first time, with the latest failure",
    () => {
      const { layer, signedIn, idx, bucket } = archive()
      return Effect.gen(function* () {
        const admin = yield* signedIn
        idx.files.set(GONE.path, { body: "", status: 503 })

        const outcome = yield* retryUnavailableAttachment(admin, GONE)

        assert.deepStrictEqual(outcome, {
          stored: false,
          reason: "IDX answered 503",
        })
        assert.deepStrictEqual(bucket.puts, [])
        assert.deepStrictEqual(yield* listed(admin), {
          total: 1,
          newly: 1,
          attachments: [
            {
              ...GONE,
              day: WibDate.make("2026-11-26"),
              firstFailedAt: iso(FIRST_FAILED),
              unavailableAt: iso(UNAVAILABLE),
              lastError: "IDX answered 503",
              lastStatus: 503,
            },
          ],
        })
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "keeps a file IDX still answers 404 for listed, asking for no attention",
    () => {
      const { layer, signedIn } = archive()
      return Effect.gen(function* () {
        const admin = yield* signedIn

        const outcome = yield* retryUnavailableAttachment(admin, GONE)

        assert.deepStrictEqual(outcome, {
          stored: false,
          reason: "IDX answered 404",
        })
        assert.deepStrictEqual(yield* listed(admin), {
          total: 1,
          newly: 0,
          attachments: [
            {
              ...GONE,
              day: WibDate.make("2026-11-26"),
              firstFailedAt: iso(FIRST_FAILED),
              unavailableAt: iso(UNAVAILABLE),
              lastError: "IDX answered 404",
              lastStatus: 404,
            },
          ],
        })
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect("leaves a file that failed again to no run", () => {
    const { layer, signedIn, idx, run } = archive()
    return Effect.gen(function* () {
      const admin = yield* signedIn
      yield* retryUnavailableAttachment(admin, GONE)
      idx.requests.length = 0

      yield* run(RETRIED + HOUR)

      assert.deepStrictEqual(fileRequests(idx), [])
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "stores the object the bucket already holds, without asking IDX",
    () => {
      const { layer, signedIn, idx, bucket } = archive()
      return Effect.gen(function* () {
        const admin = yield* signedIn
        bucket.objects.set(OBJECT, {
          body: "held",
          contentType: "application/pdf",
          customMetadata: {},
        })

        const outcome = yield* retryUnavailableAttachment(admin, GONE)

        assert.deepStrictEqual(outcome, { stored: true })
        assert.deepStrictEqual(idx.requests, [])
        assert.strictEqual(bucket.fileAt(OBJECT)?.body, "held")
        assert.strictEqual((yield* listed(admin)).total, 0)
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "is refused while a run is in progress, and asks IDX nothing",
    () => {
      const { layer, signedIn, idx } = archive()
      return Effect.gen(function* () {
        const admin = yield* signedIn
        yield* runDisclosuresNow(admin)
        yield* TestClock.adjust("1 hour")

        const refused = yield* Effect.flip(
          retryUnavailableAttachment(admin, GONE)
        )

        assert.deepStrictEqual(
          refused,
          new Conflict({ message: "A run is in progress." })
        )
        assert.deepStrictEqual(idx.requests, [])
        assert.strictEqual((yield* listed(admin)).total, 1)
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect("retries once the run has ended", () => {
    const { layer, signedIn, workflow, idx } = archive()
    return Effect.gen(function* () {
      const admin = yield* signedIn
      const { id } = yield* runDisclosuresNow(admin)
      const instance = workflow.instances.get(id)
      assert.isDefined(instance)
      instance.status = "errored"
      idx.files.set(GONE.path, { body: bodyOf(GONE.path) })

      assert.deepStrictEqual(yield* retryUnavailableAttachment(admin, GONE), {
        stored: true,
      })
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "fetches only a path the index holds as unavailable for that disclosure",
    () => {
      const { layer, signedIn, idx, bucket } = archive()
      return Effect.gen(function* () {
        const admin = yield* signedIn
        const refs: ReadonlyArray<UnavailableAttachmentRef> = [
          // One the client made up.
          { ...GONE, path: "/StaticData/made-up.pdf" },
          { ...GONE, path: ".evil.example/x.pdf" },
          // Another disclosure's.
          {
            ...GONE,
            disclosure: DisclosureKey.make("20261126081455-OTHER"),
          },
          // Stored already.
          { ...GONE, path: pathOf("here.pdf") },
        ]
        for (const ref of refs)
          assert.deepStrictEqual(
            yield* Effect.flip(retryUnavailableAttachment(admin, ref)),
            new Conflict({
              message: "This attachment is no longer unavailable.",
            })
          )
        assert.deepStrictEqual(idx.requests, [])
        assert.deepStrictEqual(bucket.puts, [])
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect("tries no attachment that still waits for a run", () => {
    const { layer, mails, run, idx } = archive()
    return Effect.gen(function* () {
      yield* run(FIRST_FAILED)
      const admin = yield* signIn(mails, ADMIN_EMAIL)
      idx.requests.length = 0

      const refused = yield* Effect.flip(
        retryUnavailableAttachment(admin, GONE)
      )

      assert.strictEqual(refused._tag, "Conflict")
      assert.deepStrictEqual(idx.requests, [])
    }).pipe(Effect.provide(layer))
  })

  it.effect("a run that starts during a retry leaves the file to it", () => {
    const { layer, signedIn, run, idx, bucket } = archive()
    return Effect.gen(function* () {
      const admin = yield* signedIn
      idx.files.set(GONE.path, { body: bodyOf(GONE.path) })
      // The run starts and ends once the retry asks IDX for the file.
      const racing = Layer.effect(
        HttpClient.HttpClient,
        Effect.map(HttpClient.HttpClient, (client) =>
          HttpClient.tapRequest(client, () => Effect.orDie(run(RETRIED + 1000)))
        )
      ).pipe(Layer.provide(idx.layer))

      const outcome = yield* retryUnavailableAttachment(admin, GONE).pipe(
        Effect.provide(racing)
      )

      assert.deepStrictEqual(outcome, { stored: true })
      // The run listed its days.
      assert.isAbove(idx.requests.length, 1)
      assert.deepStrictEqual(fileRequests(idx), [GONE.path])
      assert.deepStrictEqual(pointerPuts(bucket), [OBJECT])
      assert.strictEqual((yield* listed(admin)).total, 0)
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "records the bucket's refusal as the last failure, and keeps the file unavailable since the first time",
    () => {
      const { layer, signedIn, idx, bucket } = archive()
      return Effect.gen(function* () {
        const admin = yield* signedIn
        idx.files.set(GONE.path, { body: bodyOf(GONE.path) })
        bucket.failPut = () => true

        const outcome = yield* retryUnavailableAttachment(admin, GONE)

        const refused = "The bucket's put failed: R2 is unavailable"
        assert.deepStrictEqual(outcome, { stored: false, reason: refused })
        assert.deepStrictEqual(yield* listed(admin), {
          total: 1,
          newly: 1,
          attachments: [
            {
              ...GONE,
              day: WibDate.make("2026-11-26"),
              firstFailedAt: iso(FIRST_FAILED),
              unavailableAt: iso(UNAVAILABLE),
              lastError: refused,
              lastStatus: null,
            },
          ],
        })
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "of two retries at once the first to store the file keeps its copy and its record, and both answer stored",
    () => {
      const { layer, signedIn, idx, bucket, db } = archive()
      return Effect.gen(function* () {
        const admin = yield* signedIn
        idx.files.set(GONE.path, { body: FIRST_COPY })
        let first: RetryOutcome | undefined
        const other = Effect.gen(function* () {
          first = yield* retryUnavailableAttachment(admin, GONE).pipe(
            Effect.provide(layer)
          )
          // A minute on, IDX serves other bytes to the retry that asked
          // first.
          idx.files.set(GONE.path, { body: "a later, longer copy" })
          yield* TestClock.adjust("1 minute")
        })

        const outcome = yield* retryUnavailableAttachment(admin, GONE).pipe(
          Effect.provide(beside(idx, other))
        )

        assert.deepStrictEqual(first, { stored: true })
        assert.deepStrictEqual(outcome, { stored: true })
        assert.deepStrictEqual(fileRequests(idx), [GONE.path, GONE.path])
        assert.deepStrictEqual(pointerPuts(bucket), [OBJECT])
        assert.strictEqual(bucket.fileAt(OBJECT)?.body, FIRST_COPY)
        assert.deepStrictEqual(indexed(db), FIRST_STORED)
        assert.strictEqual((yield* listed(admin)).total, 0)
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "a retry whose download fails after another stored the file answers stored, and records no failure",
    () => {
      const { layer, signedIn, idx, bucket, db } = archive()
      return Effect.gen(function* () {
        const admin = yield* signedIn
        idx.files.set(GONE.path, { body: FIRST_COPY })
        const other = Effect.gen(function* () {
          yield* retryUnavailableAttachment(admin, GONE).pipe(
            Effect.provide(layer)
          )
          idx.files.set(GONE.path, { body: "", status: 503 })
          yield* TestClock.adjust("1 minute")
        })

        const outcome = yield* retryUnavailableAttachment(admin, GONE).pipe(
          Effect.provide(beside(idx, other))
        )

        assert.deepStrictEqual(outcome, { stored: true })
        assert.strictEqual(bucket.fileAt(OBJECT)?.body, FIRST_COPY)
        assert.deepStrictEqual(indexed(db), FIRST_STORED)
        assert.strictEqual((yield* listed(admin)).total, 0)
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "a retry the bucket refuses after another stored the file answers stored, and records no failure",
    () => {
      const { layer, signedIn, idx, bucket, db } = archive()
      return Effect.gen(function* () {
        const admin = yield* signedIn
        idx.files.set(GONE.path, { body: FIRST_COPY })
        const other = Effect.gen(function* () {
          yield* retryUnavailableAttachment(admin, GONE).pipe(
            Effect.provide(layer)
          )
          bucket.failPut = () => true
          yield* TestClock.adjust("1 minute")
        })

        const outcome = yield* retryUnavailableAttachment(admin, GONE).pipe(
          Effect.provide(beside(idx, other))
        )

        assert.deepStrictEqual(outcome, { stored: true })
        assert.strictEqual(bucket.fileAt(OBJECT)?.body, FIRST_COPY)
        assert.deepStrictEqual(indexed(db), FIRST_STORED)
      }).pipe(Effect.provide(layer))
    }
  )

  // A run's `files:` step stores a file through storeAttachment. A step
  // attempted again still holds a file its first attempt made unavailable,
  // so it may store it beside a retry.
  it.effect(
    "a retry that downloads the file while a run's step stores it leaves the step's copy and record",
    () => {
      const { layer, signedIn, idx, bucket, db } = archive()
      return Effect.gen(function* () {
        const admin = yield* signedIn
        idx.files.set(GONE.path, { body: FIRST_COPY })
        let step: FileOutcome | undefined
        const other = Effect.gen(function* () {
          step = yield* storeAttachment(GONE).pipe(Effect.provide(layer))
          idx.files.set(GONE.path, { body: "a later, longer copy" })
          yield* TestClock.adjust("1 minute")
        })

        const outcome = yield* retryUnavailableAttachment(admin, GONE).pipe(
          Effect.provide(beside(idx, other))
        )

        assert.deepStrictEqual(step, { stored: true })
        assert.deepStrictEqual(outcome, { stored: true })
        assert.deepStrictEqual(pointerPuts(bucket), [OBJECT])
        assert.strictEqual(bucket.fileAt(OBJECT)?.body, FIRST_COPY)
        assert.deepStrictEqual(indexed(db), FIRST_STORED)
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "a run's step whose download fails after a retry stored the file counts it stored, and records no failure",
    () => {
      const { layer, signedIn, idx, bucket, db } = archive()
      return Effect.gen(function* () {
        const admin = yield* signedIn
        idx.files.set(GONE.path, { body: FIRST_COPY })
        const other = Effect.gen(function* () {
          yield* retryUnavailableAttachment(admin, GONE).pipe(
            Effect.provide(layer)
          )
          idx.files.set(GONE.path, { body: "", status: 404 })
          yield* TestClock.adjust("1 minute")
        })

        const step = yield* storeAttachment(GONE).pipe(
          Effect.provide(beside(idx, other))
        )

        assert.deepStrictEqual(step, { stored: true })
        assert.strictEqual(bucket.fileAt(OBJECT)?.body, FIRST_COPY)
        assert.deepStrictEqual(indexed(db), FIRST_STORED)
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "answers not found to a member, and sends a visitor to sign-in",
    () => {
      const { layer, signedIn, mails, idx } = archive()
      return Effect.gen(function* () {
        yield* signedIn
        const member = yield* signIn(mails, "ayu@example.com")

        const refused = yield* Effect.flip(
          retryUnavailableAttachment(member, GONE)
        )
        const visitor = yield* Effect.flip(
          retryUnavailableAttachment(headers(), GONE)
        )

        assert.strictEqual(refused._tag, "NotFound")
        assert.deepStrictEqual(
          visitor,
          new Unauthorized({
            redirectTo: "/sign-in?redirect=%2Fadmin%2Fdisclosures",
          })
        )
        assert.deepStrictEqual(idx.requests, [])
      }).pipe(Effect.provide(layer))
    }
  )
})
