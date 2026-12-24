// Who may read the Disclosure list, /admin/disclosures/list. What it lists
// is ../disclosures/disclosure-list.test.ts's.
import { assert, describe, it } from "@effect/vitest"
import { Unauthorized } from "@workspace/server"
import { Effect, Layer } from "effect"

import { disclosureListPage } from "@/server/admin/disclosure-list"

import {
  ADMIN_EMAIL,
  cookiesFrom,
  linkIn,
  post,
  seam,
  send,
} from "../auth/seam.ts"
import { memoryArchiveDb } from "../archive/memory-archive-db.ts"

const listWorld = () => {
  const auth = seam()
  const db = memoryArchiveDb()
  db.database
    .prepare(
      "INSERT INTO disclosure_version (disclosure_key, language, day, " +
        "object_key, stored_at) VALUES (?, 'en', '2026-11-10', 'x', 'y')"
    )
    .run("20261110090000-D/1")
  return { ...auth, layer: Layer.mergeAll(auth.layer, db.layer) }
}

const headers = (cookie?: string) =>
  new Headers(cookie === undefined ? {} : { cookie })

const signedIn = Effect.fnUntraced(function* (
  mails: ReturnType<typeof seam>["mails"],
  email: string
) {
  yield* post("/sign-up/email", {
    email,
    password: "correct horse",
    name: "Adi",
    callbackURL: "/",
  })
  return cookiesFrom(yield* send(linkIn(mails.at(-1))))
})

describe("the Disclosure list page", () => {
  it.effect("sends a visitor with no session to sign-in", () => {
    const { layer } = listWorld()
    return Effect.gen(function* () {
      const error = yield* Effect.flip(disclosureListPage(headers(), {}))
      assert.deepStrictEqual(
        error,
        new Unauthorized({
          redirectTo: "/sign-in?redirect=%2Fadmin%2Fdisclosures%2Flist",
        })
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("answers not found to a member", () => {
    const { layer, mails } = listWorld()
    return Effect.gen(function* () {
      const cookie = yield* signedIn(mails, "ayu@example.com")
      const error = yield* Effect.flip(disclosureListPage(headers(cookie), {}))
      assert.strictEqual(error._tag, "NotFound")
    }).pipe(Effect.provide(layer))
  })

  it.effect("lists the disclosures for an admin", () => {
    const { layer, mails } = listWorld()
    return Effect.gen(function* () {
      const cookie = yield* signedIn(mails, ADMIN_EMAIL)
      const page = yield* disclosureListPage(headers(cookie), {})
      assert.deepStrictEqual(
        page.rows.map(({ key }) => key),
        ["20261110090000-D/1"]
      )
    }).pipe(Effect.provide(layer))
  })
})
