// Which cross-reference tables each kind of PDF is read by.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { ABOVE_5_PDF } from "@/server/holdings/above-5-pdf"
import { openPdf } from "@/server/holdings/pdf"

import { pagesOf, pdfOfObjects } from "./pdf-of.ts"

const withTrailer = (more: string) => pdfOfObjects(pagesOf([""]), more)

describe("a PDF's classic cross-reference table", () => {
  it.effect("is read beside a stream only where no newer form is", () =>
    Effect.gen(function* () {
      const bytes = withTrailer("/XRefStm 9")
      assert.strictEqual((yield* openPdf(bytes)).pages, 1)
      assert.strictEqual(
        (yield* Effect.flip(openPdf(bytes, ABOVE_5_PDF))).message,
        "The PDF was saved over"
      )
    })
  )

  it.effect("is read in one part where no newer form is", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        (yield* Effect.flip(openPdf(withTrailer("/Prev 9")))).message,
        "The PDF was saved over"
      )
    })
  )
})
