// The stored file route (spec apinrdw/kumora#1132, ticket #1135): an
// attachment's file out of the disclosure archive's bucket, for an admin,
// at the address the Disclosure list links it by.
import { assert, describe, it } from "@effect/vitest"
import { Unauthorized } from "@workspace/server"
import { Effect, Layer, Schema, Stream } from "effect"

import { attachmentFileHref } from "@/lib/attachment-file-href"
import { attachmentFileResponse } from "@/server/admin/attachment-file"
import { ArchiveBucket } from "@/server/archive/bucket"
import { sha256Hex } from "@/server/archive/hash"
import { storeFile } from "@/server/disclosures/attachment-file"
import { attachmentKey, DisclosureKey } from "@/server/disclosures/key"

import {
  ADMIN_EMAIL,
  BASE_URL,
  cookiesFrom,
  linkIn,
  post,
  seam,
  send,
} from "../auth/seam.ts"
import { memoryBucket } from "../archive/memory-bucket.ts"

const KEY = Schema.decodeSync(DisclosureKey)(
  "20261110090000-02894/FMS/OPS-BTIM/XI/26"
)
const PATH = "/StaticData/NewsAndAnnouncement/ANNOUNCEMENT/Lap #1 (final).pdf"
const PDF = new TextEncoder().encode("%PDF-1.7 a stored file")

const fileWorld = () => {
  const auth = seam()
  const bucket = memoryBucket()
  return { ...auth, bucket, layer: Layer.mergeAll(auth.layer, bucket.layer) }
}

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

// The file at the address the list links `path` of `key` by, as `cookie`
// asks for it; with `key` a string, the same address naming it instead.
const opened = Effect.fnUntraced(function* (
  cookie: string | undefined,
  key: string = KEY,
  path: string = PATH
) {
  const url = new URL(yield* attachmentFileHref(KEY, path), BASE_URL)
  url.searchParams.set("key", key)
  return yield* attachmentFileResponse(
    new Headers(cookie === undefined ? {} : { cookie }),
    url
  )
})

const bytesOf = (response: Response) =>
  Effect.promise(() => response.arrayBuffer()).pipe(
    Effect.map((buffer) => new Uint8Array(buffer))
  )

describe("the stored file route", () => {
  it.effect("serves a pointer attachment's blob inline", () => {
    const { layer, mails } = fileWorld()
    return Effect.gen(function* () {
      yield* storeFile(
        yield* attachmentKey(KEY, PATH),
        Stream.make(PDF),
        "application/pdf"
      )
      const response = yield* opened(yield* signedIn(mails, ADMIN_EMAIL))
      assert.strictEqual(response.status, 200)
      assert.strictEqual(
        response.headers.get("content-type"),
        "application/pdf"
      )
      assert.strictEqual(
        response.headers.get("content-length"),
        String(PDF.length)
      )
      assert.strictEqual(
        response.headers.get("content-disposition"),
        "inline; filename*=UTF-8''Lap%20%231%20%28final%29.pdf"
      )
      assert.deepStrictEqual(yield* bytesOf(response), PDF)
    }).pipe(Effect.provide(layer))
  })

  it.effect("serves a whole copy the migration hasn't moved yet", () => {
    const { layer, mails } = fileWorld()
    return Effect.gen(function* () {
      const bucket = yield* ArchiveBucket
      yield* bucket.put(yield* attachmentKey(KEY, PATH), PDF, {
        contentType: "application/pdf",
      })
      const response = yield* opened(yield* signedIn(mails, ADMIN_EMAIL))
      assert.strictEqual(response.status, 200)
      assert.strictEqual(
        response.headers.get("content-type"),
        "application/pdf"
      )
      assert.deepStrictEqual(yield* bytesOf(response), PDF)
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "serves the file of a copy the migration moves as the route reads it",
    () => {
      const { layer, mails, bucket } = fileWorld()
      return Effect.gen(function* () {
        const key = yield* attachmentKey(KEY, PATH)
        yield* (yield* ArchiveBucket).put(key, PDF, {
          contentType: "application/pdf",
        })
        const sha256 = yield* sha256Hex(PDF)
        const cookie = yield* signedIn(mails, ADMIN_EMAIL)
        // The attachment migration run moves the copy just before the route
        // reads it, so the read gets the pointer that replaced the whole
        // copy: a route that looked at the copy first would serve it empty.
        bucket.failGet = (read) => {
          if (read !== key) return false
          bucket.failGet = undefined
          bucket.objects.set(`blobs/${sha256}`, {
            body: new TextDecoder().decode(PDF),
            bytes: PDF,
            contentType: "application/pdf",
            customMetadata: {},
          })
          bucket.objects.set(key, {
            body: "",
            contentType: "application/pdf",
            customMetadata: { sha256, bytes: String(PDF.length) },
          })
          return false
        }
        const response = yield* opened(cookie)
        assert.strictEqual(response.status, 200)
        assert.strictEqual(
          response.headers.get("content-length"),
          String(PDF.length)
        )
        assert.deepStrictEqual(yield* bytesOf(response), PDF)
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect("offers a file a browser could run as a download", () => {
    const { layer, mails } = fileWorld()
    return Effect.gen(function* () {
      const path = "/StaticData/x/page.html"
      yield* storeFile(
        yield* attachmentKey(KEY, path),
        Stream.make(new TextEncoder().encode("<script>alert(1)</script>")),
        "text/html"
      )
      const response = yield* opened(
        yield* signedIn(mails, ADMIN_EMAIL),
        KEY,
        path
      )
      assert.strictEqual(
        response.headers.get("content-disposition"),
        "attachment; filename*=UTF-8''page.html"
      )
      assert.strictEqual(
        response.headers.get("x-content-type-options"),
        "nosniff"
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("answers not found for an attachment not stored", () => {
    const { layer, mails } = fileWorld()
    return Effect.gen(function* () {
      const cookie = yield* signedIn(mails, ADMIN_EMAIL)
      const error = yield* Effect.flip(opened(cookie))
      assert.strictEqual(error._tag, "NotFound")
    }).pipe(Effect.provide(layer))
  })

  it.effect("answers not found for an address that names no attachment", () => {
    const { layer, mails } = fileWorld()
    return Effect.gen(function* () {
      const cookie = yield* signedIn(mails, ADMIN_EMAIL)
      const error = yield* Effect.flip(opened(cookie, "not-a-key", PATH))
      assert.strictEqual(error._tag, "NotFound")
    }).pipe(Effect.provide(layer))
  })

  it.effect("refuses a member, without reading the bucket", () => {
    const { layer, mails, bucket } = fileWorld()
    return Effect.gen(function* () {
      yield* storeFile(
        yield* attachmentKey(KEY, PATH),
        Stream.make(PDF),
        "application/pdf"
      )
      const reads = bucket.gets.length
      const error = yield* Effect.flip(
        opened(yield* signedIn(mails, "ayu@example.com"))
      )
      assert.strictEqual(error._tag, "NotFound")
      assert.strictEqual(bucket.gets.length, reads)
    }).pipe(Effect.provide(layer))
  })

  it.effect("sends a visitor with no session to sign-in, then back", () => {
    const { layer } = fileWorld()
    return Effect.gen(function* () {
      const error = yield* Effect.flip(opened(undefined))
      const href = yield* attachmentFileHref(KEY, PATH)
      assert.deepStrictEqual(
        error,
        new Unauthorized({
          redirectTo: `/sign-in?redirect=${encodeURIComponent(href)}`,
        })
      )
    }).pipe(Effect.provide(layer))
  })
})
