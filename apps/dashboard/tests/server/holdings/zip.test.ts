import { deflateRawSync } from "node:zlib"

import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { entryText, MAX_ENTRY_BYTES, zipEntries } from "@/server/holdings/zip"

import { zipOf, zipOfDeflated } from "./zip-of.ts"

const NAME = "Balancepos20261030.txt"

// A zip of one entry, `NAME`, whose text is `size` spaces.
const zipOfSpaces = (size: number) =>
  zipOf([[NAME, new Uint8Array(size).fill(0x20)]])

const DEFLATED = deflateRawSync(new Uint8Array(1000).fill(0x20))

const read = Effect.fnUntraced(function* (bytes: Uint8Array) {
  return yield* entryText(bytes, yield* zipEntries(bytes), NAME)
})

describe("a zip entry", () => {
  it.effect("inflates whole at the largest size it accepts", () =>
    Effect.gen(function* () {
      const text = yield* read(yield* zipOfSpaces(MAX_ENTRY_BYTES))
      assert.strictEqual(text.length, MAX_ENTRY_BYTES)
    })
  )

  it.effect("is refused once it inflates past the largest size", () =>
    Effect.gen(function* () {
      const bytes = yield* zipOfSpaces(MAX_ENTRY_BYTES + 1)
      const error = yield* Effect.flip(
        Effect.map(read(bytes), (text) => text.length)
      )
      assert.strictEqual(
        error.message,
        `${NAME} inflates past ${MAX_ENTRY_BYTES} bytes`
      )
    })
  )

  it.effect("cut short is refused as one that doesn't inflate", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        read(yield* zipOfDeflated([[NAME, DEFLATED.subarray(0, 5), 1000]]))
      )
      assert.strictEqual(error.message, `${NAME} doesn't inflate`)
    })
  )

  it.effect("that is corrupt is refused as one that doesn't inflate", () =>
    Effect.gen(function* () {
      const corrupt = new Uint8Array([0xff, 0xff, 0xff])
      const error = yield* Effect.flip(
        read(yield* zipOfDeflated([[NAME, corrupt, 1000]]))
      )
      assert.strictEqual(error.message, `${NAME} doesn't inflate`)
    })
  )

  it.effect("stored, not deflated, is refused past the largest size", () =>
    Effect.gen(function* () {
      const stored = (size: number) =>
        Effect.map(
          zipOfDeflated([[NAME, new Uint8Array(size).fill(0x20), size]]),
          (zip) => {
            // The method in the directory's one entry, before the 22-byte end.
            new DataView(zip.buffer).setUint16(
              zip.length - 22 - 46 - NAME.length + 10,
              0,
              true
            )
            return zip
          }
        )
      const whole = yield* read(yield* stored(MAX_ENTRY_BYTES))
      assert.strictEqual(whole.length, MAX_ENTRY_BYTES)
      const error = yield* Effect.flip(read(yield* stored(MAX_ENTRY_BYTES + 1)))
      assert.strictEqual(
        error.message,
        `${NAME} inflates past ${MAX_ENTRY_BYTES} bytes`
      )
    })
  )
})
