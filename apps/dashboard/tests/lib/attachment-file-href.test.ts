// A stored file's address (src/lib/attachment-file-href.ts): what the
// Disclosure list writes in its search, the stored file route reads back.
import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"

import {
  attachmentFileHref,
  attachmentFileOf,
} from "@/lib/attachment-file-href"
import { DisclosureKey } from "@/server/disclosures/key"

const KEY = Schema.decodeSync(DisclosureKey)(
  "20261110090000-02894/FMS/OPS-BTIM/XI/26"
)
const PATH = "/StaticData/NewsAndAnnouncement/ANNOUNCEMENT/Lap #1 (final).pdf"

describe("a stored file's address", () => {
  it.effect("reads back the key and path it was written with", () =>
    Effect.gen(function* () {
      const { searchParams } = new URL(
        yield* attachmentFileHref(KEY, PATH),
        "https://dashboard.test"
      )
      assert.deepStrictEqual(yield* attachmentFileOf(searchParams), {
        key: KEY,
        path: PATH,
      })
    })
  )

  it.effect("reads null for what a search doesn't name", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* attachmentFileOf(new URLSearchParams()), {
        key: null,
        path: null,
      })
    })
  )
})
