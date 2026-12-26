import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"

import {
  attachmentFileName,
  attachmentUrl,
  DisclosureKey,
  publishedAt,
} from "@/server/disclosures/key"

describe("a disclosure key", () => {
  const isKey = Schema.is(DisclosureKey)

  it("starts with a WIB time that a day of the calendar has", () => {
    assert.isTrue(isKey("20261124235959-1"))
    for (const key of [
      "20261124240000-1",
      "20261124236000-1",
      "20261124235960-1",
      "20261131120000-1",
      "20261124120000",
    ])
      assert.isFalse(isKey(key), key)
  })

  it.effect("was published at its time, in WIB", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* publishedAt(
          Schema.decodeUnknownSync(DisclosureKey)("20261124230949-02894/X")
        ),
        "2026-11-24T16:09:49.000Z"
      )
    })
  )
})

describe("an attachment's file name", () => {
  it.effect(
    "is its path's last part, or the whole path when that is empty",
    () =>
      Effect.gen(function* () {
        assert.strictEqual(
          yield* attachmentFileName("/StaticData/a/Laporan 1.pdf"),
          "Laporan 1.pdf"
        )
        assert.strictEqual(
          yield* attachmentFileName("Laporan.pdf"),
          "Laporan.pdf"
        )
        assert.strictEqual(
          yield* attachmentFileName("StaticData/a/"),
          "StaticData/a/"
        )
      })
  )
})

describe("an attachment's URL", () => {
  it.effect("is its path on www.idx.id", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* attachmentUrl("/StaticData/a%20b.pdf"),
        "https://www.idx.id/StaticData/a%20b.pdf"
      )
    })
  )

  it.effect("stays on www.idx.id whatever path IDX lists", () =>
    Effect.gen(function* () {
      for (const path of [
        ".evil.example/x.pdf",
        "@evil.example/x.pdf",
        "//evil.example/x.pdf",
        ":8080/x.pdf",
        "\\\\evil.example\\x.pdf",
        "javascript:alert(1)",
        "",
      ])
        assert.strictEqual(
          new URL(yield* attachmentUrl(path)).origin,
          "https://www.idx.id",
          path
        )
    })
  )
})
