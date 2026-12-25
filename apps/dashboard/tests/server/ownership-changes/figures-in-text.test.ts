import { assert, describe, it } from "@effect/vitest"
import { Effect, Option } from "effect"

import type { Report } from "@/server/ownership-changes/answer"
import { missingFigure } from "@/server/ownership-changes/figures-in-text"

const reportOf = (
  before: number | null,
  after: number | null = null,
  shares: ReadonlyArray<number | null> = []
): Report => ({
  holder: "PT Contoh",
  stock_code: null,
  is_director_or_commissioner: null,
  shares_before: before,
  shares_after: after,
  voting_pct_before: 75.46,
  voting_pct_after: 75.04,
  transactions: shares.map((each) => ({
    kind: "sell",
    ownership: null,
    shares: each,
    price_rp: 146,
    date: null,
    purpose: null,
  })),
})

const missing = (report: Report, text: string) =>
  Effect.map(missingFigure([report], text), Option.getOrNull)

describe("a share figure in the text", () => {
  for (const [why, figure, text] of [
    ["grouped by dots", 4_022_247_263, "Sebelum  4.022.247.263  lembar"],
    ["grouped by commas", 4_022_247_263, "Before  4,022,247,263  shares"],
    ["grouped by spaces", 4_022_247_263, "Sebelum 4 022 247 263 lembar"],
    ["not grouped", 4615, "Jumlah saham: 4615"],
    ["with a decimal tail after dots", 1234, "Jumlah 1.234,00 saham"],
    ["with a decimal tail after commas", 1234, "Total 1,234.00 shares"],
    ["with a decimal tail, not grouped", 4615, "Jumlah 4615,00 saham"],
    ["with a decimal tail, split into runs", 1234, "Jumlah 1  234,00 saham"],
    ["with a decimal tail split off", 1234, "Jumlah 1234  ,00 saham"],
    ["with a decimal tail at a sentence's end", 1234, "menjadi 1234,00. Harga"],
    [
      "with a decimal tail, split into runs at a sentence's end",
      1234,
      "menjadi 1  234,00. Harga",
    ],
    // A real e-reporting form's, the filer's own typo.
    ["with a decimal, as filed", 119.7, "Sebelum Transaksi  119,7"],
    ["of half a share", 1234.5, "Jumlah 1.234,50 saham"],
    ["stuck to words", 22_525_000, "sebanyakRp.22.525.000lembar"],
    ["at a sentence's end", 1_987_500, "dijual 1.987.500. Harga 160"],
    ["before a comma and a percentage", 1_000_000, "dari 1.000.000, 5% saham"],
    // As our PDF reader found SPMA's, its runs two spaces apart.
    ["split into runs", 4_022_247_263, "transaksi  4  .0  22.247.263  lembar"],
    ["its last digit split off", 848_067_232, "848.067.23  2  saham"],
    ["split after a separator", 4_022_247_263, "Sebelum  4.  022.247.263"],
    ["wrapped onto the next line", 4_022_247_263, "Sebelum 4.022.\n247.263"],
    ["after its item number", 10_000, "1  10.000  saham"],
    ["after its item number and dot", 1_000_000, "7.  1.000.000  lembar"],
    ["after its item number and dot, under a million", 100_000, "7.  100.000"],
    [
      "split into runs at a sentence's end",
      4_022_247_263,
      "menjadi  4  .0  22.247.263.  Harga",
    ],
    [
      "split after a separator at a sentence's end",
      4_022_247_263,
      "menjadi  4.022.  247.263.  Harga",
    ],
    ["beside another figure", 5_000_000, "100.000  5.000.000  4.900.000"],
    ["under another figure", 200_000, "100.000\n200.000\n300.000"],
    ["after a decimal", 1_000_000, "10,68  1.000.000  saham"],
  ] as const)
    it.effect(`is found ${why}`, () =>
      Effect.gen(function* () {
        assert.isNull(yield* missing(reportOf(figure), text))
      })
    )

  for (const [why, figure, text] of [
    ["the end of a longer number", 22_247_263, "Sebelum 4.022.247.263 lembar"],
    ["the start of a longer number", 4022, "Sebelum 4.022.247.263 lembar"],
    ["part of a number not grouped", 615, "Jumlah saham: 4615"],
    [
      "the end of a number split into runs",
      22_247_263,
      "transaksi  4  .0  22.247.263  lembar",
    ],
    [
      "the end of a number split after a separator",
      247_263,
      "Sebelum  4.022.  247.263",
    ],
    [
      "a number split into runs with a digit lost",
      84_806_723,
      "848.067.23  2  saham",
    ],
    ["a number with digits added", 399_972_734_263, "3  .999.722.263  lembar"],
    ["a percentage's digits", 7504, "7  5  ,  04  %"],
    ["a number of thousands read as a decimal", 3.602, "Jumlah 3.602 saham"],
    ["nowhere in it", 500, "Jumlah saham: -"],
    ["two figures' digits run together", 100_000_200_000, "100.000  200.000"],
    [
      "the end of a number split into runs at a sentence's end",
      22_247_263,
      "menjadi  4  .0  22.247.263.  Harga",
    ],
  ] as const)
    it.effect(`is missing when it is ${why}`, () =>
      Effect.gen(function* () {
        assert.strictEqual(yield* missing(reportOf(figure), text), figure)
      })
    )

  it.effect(
    "is asked of the shares before, after and of every transaction",
    () =>
      Effect.gen(function* () {
        const text = "Sebelum 1.000, setelah 700. Dijual 100 dan 200"
        assert.isNull(yield* missing(reportOf(1000, 700, [100, 200]), text))
        assert.strictEqual(
          yield* missing(reportOf(1001, 700, [100, 200]), text),
          1001
        )
        assert.strictEqual(
          yield* missing(reportOf(1000, 701, [100, 200]), text),
          701
        )
        assert.strictEqual(
          yield* missing(reportOf(1000, 700, [100, 201]), text),
          201
        )
      })
  )

  it.effect("is not asked for when it is none or zero", () =>
    Effect.gen(function* () {
      assert.isNull(
        yield* missing(reportOf(null, 0, [null, 0]), "Jumlah saham: Nihil")
      )
    })
  )
})
