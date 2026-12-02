import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { attachmentUrl } from "@/server/disclosures/key"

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
