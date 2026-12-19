import { assert, describe, it } from "@effect/vitest"
import { Conflict, NotFound } from "@workspace/server"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"

import {
  migrateAttachmentsNow,
  openedAttachmentMigrationRun,
} from "@/server/admin/attachment-migration"
import { RunId } from "@/server/archive/run"
import { ArchiveWorkflow } from "@/server/archive/workflow"
import type { AttachmentMigrationResult } from "@/server/attachment-migration/run-result"
import { AttachmentMigrationWorkflow } from "@/server/attachment-migration/runs"
import type { Mail } from "@/server/auth/mailer"
import { DisclosureKey } from "@/server/disclosures/key"

import { plain } from "../../plain.ts"
import { fakeWorkflow } from "../archive/fake-workflow.ts"
import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBucket } from "../archive/memory-bucket.ts"
import {
  ATTACHMENT_MIGRATION,
  latestRunId,
  seedRun,
  storedRun,
} from "../archive/runs.ts"
import {
  ADMIN_EMAIL,
  cookiesFrom,
  linkIn,
  post,
  seam,
  send,
} from "../auth/seam.ts"

const NOW = Date.parse("2026-12-19T03:00:00.000Z")

const headers = (cookie?: string) =>
  new Headers(cookie === undefined ? {} : { cookie })

const verified = (mails: ReadonlyArray<Mail>) =>
  Effect.fnUntraced(function* (email: string, name: string) {
    yield* post("/sign-up/email", {
      email,
      password: "correct horse",
      name,
      callbackURL: "/",
    })
    return cookiesFrom(yield* send(linkIn(mails.at(-1))))
  })

const PARTIAL: AttachmentMigrationResult = {
  id: RunId.make("admin-1796000000000"),
  trigger: "admin",
  startedAt: "2026-12-18T03:00:00.000Z",
  finishedAt: "2026-12-18T09:00:00.000Z",
  outcome: "partial",
  attachmentsMoved: 99_999,
  attachmentsFailed: 1,
  failures: [
    {
      disclosure: DisclosureKey.make("20261119090000-A/1"),
      path: "/gone.pdf",
      message: "The bucket has no object at its key",
    },
  ],
  more: true,
  error: null,
}

const admin = () => {
  const auth = seam()
  const db = memoryArchiveDb()
  const workflow = fakeWorkflow()
  return {
    db,
    workflow,
    mails: auth.mails,
    layer: Layer.mergeAll(
      auth.layer,
      db.layer,
      memoryBucket().layer,
      Layer.effect(
        AttachmentMigrationWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(workflow.layer))
    ),
  }
}

describe("Migrate now", () => {
  it.effect("is an admin's alone", () => {
    const { layer, mails, workflow } = admin()
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)("ayu@example.com", "Ayu")
      for (const from of [headers(), headers(cookie)])
        yield* Effect.flip(migrateAttachmentsNow(from))
      assert.strictEqual(workflow.instances.size, 0)
    }).pipe(Effect.provide(layer))
  })

  it.effect("starts an admin run named by the time, and no second one", () => {
    const { layer, mails, workflow, db } = admin()
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      yield* TestClock.setTime(NOW)
      const id = `admin-${NOW}`
      assert.deepStrictEqual(yield* migrateAttachmentsNow(headers(cookie)), {
        id,
      })
      assert.deepStrictEqual(workflow.instances.get(id)?.options.params, {
        trigger: "admin",
      })
      assert.deepInclude(storedRun(db, ATTACHMENT_MIGRATION, id), {
        outcome: "running",
        trigger: "admin",
      })
      yield* TestClock.adjust(1000)
      assert.deepStrictEqual(
        yield* Effect.flip(migrateAttachmentsNow(headers(cookie))),
        new Conflict({ message: "A run is in progress." })
      )
      assert.deepStrictEqual([...workflow.instances.keys()], [id])
      assert.strictEqual(latestRunId(db, ATTACHMENT_MIGRATION), id)
    }).pipe(Effect.provide(layer))
  })
})

describe("an attachment migration run the run log opens", () => {
  it.effect("is an admin's alone, and has its whole record", () => {
    const { layer, mails, db } = admin()
    seedRun(db, ATTACHMENT_MIGRATION, PARTIAL, { latest: true })
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW)
      const member = yield* verified(mails)("ayu@example.com", "Ayu")
      assert.deepStrictEqual(
        yield* Effect.flip(
          openedAttachmentMigrationRun(headers(member), PARTIAL.id)
        ),
        new NotFound({ message: "" })
      )
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const opened = yield* openedAttachmentMigrationRun(
        headers(cookie),
        PARTIAL.id
      )
      assert.deepStrictEqual(plain(opened).run.result, plain(PARTIAL))
    }).pipe(Effect.provide(layer))
  })
})
