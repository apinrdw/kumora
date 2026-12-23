import { assert, describe, it } from "@effect/vitest"
import { Conflict } from "@workspace/server"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"

import { setCategoryParsing } from "@/server/admin/disclosures"
import {
  ownershipChangesPage,
  parseOwnershipChangesNow,
} from "@/server/admin/ownership-changes"
import { ArchiveWorkflow } from "@/server/archive/workflow"
import type { Mail } from "@/server/auth/mailer"
import {
  OwnershipChangeParseWorkflow,
  scheduledOwnershipChangeRun,
} from "@/server/ownership-changes/runs"

import { plain } from "../../plain.ts"
import { fakeWorkflow } from "../archive/fake-workflow.ts"
import {
  ADMIN_EMAIL,
  cookiesFrom,
  linkIn,
  post,
  seam,
  send,
} from "../auth/seam.ts"
import { recorded } from "../ownership-changes/fake-xai.ts"
import { changeOf, changesWorld } from "../ownership-changes/world.ts"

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

// 1 December 2026, 21:00 WIB.
const NOW = Date.parse("2026-12-01T14:00:00Z")

const changes = () => {
  const auth = seam()
  const world = changesWorld()
  const workflow = fakeWorkflow()
  return {
    ...world,
    mails: auth.mails,
    workflow,
    layer: Layer.mergeAll(
      auth.layer,
      world.bucket.layer,
      world.db.layer,
      world.holdings.layer,
      Layer.effect(
        OwnershipChangeParseWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(workflow.layer))
    ),
  }
}

describe("the ownership-change coverage", () => {
  it.effect(
    "counts those parsed, not adding up, failed and waiting, and lists the troubled",
    () => {
      const w = changes()
      return Effect.gen(function* () {
        const cookie = yield* verified(w.mails)(ADMIN_EMAIL, "Adi")
        w.publish(changeOf("JSMR"))
        w.publish(changeOf("BJTM"))
        w.publish(changeOf("HMSP"))
        w.publish(changeOf("TRIS"))
        w.xai.replies.set("jsmr.pdf", recorded("jsmr"))
        w.xai.replies.set("bjtm.pdf", recorded("bjtm"))
        w.xai.replies.set("hmsp.pdf", recorded("hmsp"))
        w.xai.replies.set("tris.pdf", { status: 429 })
        yield* w.archive()
        yield* w.parse

        const { coverage } = plain(yield* ownershipChangesPage(headers(cookie)))

        assert.deepStrictEqual(coverage, {
          parserVersion: "grok-4.3/1",
          parsed: 2,
          notAddingUp: [
            { disclosure: "20261124101500-LK/BJTM", stockCode: "BJTM" },
          ],
          failed: [
            {
              disclosure: "20261124101500-LK/HMSP",
              stockCode: "HMSP",
              message: "Grok found no figures in its files",
            },
          ],
          failedCount: 1,
          waiting: 1,
        })
      }).pipe(Effect.provide(w.layer))
    }
  )

  it.effect("is an admin's alone to read", () => {
    const w = changes()
    return Effect.gen(function* () {
      const cookie = yield* verified(w.mails)("ayu@example.com", "Ayu")
      for (const from of [undefined, cookie]) {
        const failure = yield* Effect.flip(ownershipChangesPage(headers(from)))
        assert.notInstanceOf(failure, Conflict)
      }
    }).pipe(Effect.provide(w.layer))
  })
})

describe("parsing ownership changes", () => {
  it.effect(
    "starts off: no scheduled run and no Parse now; on, both start one",
    () => {
      const w = changes()
      return Effect.gen(function* () {
        const cookie = yield* verified(w.mails)(ADMIN_EMAIL, "Adi")
        yield* TestClock.setTime(NOW)
        yield* scheduledOwnershipChangeRun(NOW)
        assert.deepStrictEqual(
          yield* Effect.flip(parseOwnershipChangesNow(headers(cookie))),
          new Conflict({ message: "Parsing ownership changes is off." })
        )
        assert.strictEqual(w.workflow.instances.size, 0)

        yield* setCategoryParsing(headers(cookie), {
          category: "ownership-change",
          parsing: true,
        })
        yield* scheduledOwnershipChangeRun(NOW)
        assert.deepStrictEqual(
          [...w.workflow.instances.values()].map(
            ({ options }) => options.params
          ),
          [{ trigger: "cron" }]
        )
      }).pipe(Effect.provide(w.layer))
    }
  )

  it.effect("starts a run when an admin parses now, while it is on", () => {
    const w = changes()
    return Effect.gen(function* () {
      const cookie = yield* verified(w.mails)(ADMIN_EMAIL, "Adi")
      yield* TestClock.setTime(NOW)
      yield* setCategoryParsing(headers(cookie), {
        category: "ownership-change",
        parsing: true,
      })
      yield* parseOwnershipChangesNow(headers(cookie))
      assert.deepStrictEqual(
        [...w.workflow.instances.values()].map(({ options }) => options.params),
        [{ trigger: "admin" }]
      )
      const other = yield* verified(w.mails)("ayu@example.com", "Ayu")
      const failure = yield* Effect.flip(
        parseOwnershipChangesNow(headers(other))
      )
      assert.notInstanceOf(failure, Conflict)
    }).pipe(Effect.provide(w.layer))
  })
})
