// The harness of the bounded heap tests: where a bundled worker runs from.
import { NodeServices } from "@effect/platform-node"
import { assert, describe, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"

import { bundled, inBoundedHeap } from "./bounded-heap.ts"

const exists = Effect.fnUntraced(function* (url: URL) {
  const path = yield* Path.Path
  const fs = yield* FileSystem.FileSystem
  return yield* fs.exists(path.dirname(yield* path.fromFileUrl(url)))
}, Effect.provide(NodeServices.layer))

describe("a bundled worker", () => {
  const ran: Array<URL> = []

  describe("while its tests run", () => {
    const worker = bundled(
      new URL("../ownership-changes/figures-in-text-worker.ts", import.meta.url)
    )

    it.live("runs from one file, whose URL is short in a stack trace", () =>
      Effect.gen(function* () {
        const url = yield* worker
        ran.push(url)
        assert.strictEqual(url.protocol, "file:")
        assert.strictEqual(yield* worker, url)
        assert.isTrue(yield* exists(url))
        assert.strictEqual(
          yield* inBoundedHeap(url, { figure: 111, text: "111" }, 40),
          "found"
        )
      })
    )
  })

  it.live("leaves no file once they finish", () =>
    Effect.gen(function* () {
      assert.lengthOf(ran, 1)
      for (const url of ran) assert.isFalse(yield* exists(url))
    })
  )
})
