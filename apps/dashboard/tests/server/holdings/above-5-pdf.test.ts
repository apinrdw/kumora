// The holders-above-5% list read from the PDFs IDX published it in before its
// xlsx reports, into the rows an xlsx report's are.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { parseAbove5Day } from "@/server/holdings/above-5"
import { above5PdfDay } from "@/server/holdings/above-5-pdf"

import {
  ADDRESS,
  FONT,
  type List,
  type ListHolder,
  listObjects,
  listPdf,
} from "./above-5-pdf-of.ts"
import { memoryHoldingsDb } from "./memory-holdings-db.ts"
import {
  editPdf,
  packedPdfOfObjects,
  pdfOfObjects,
  savedOver,
  streamObject,
} from "./pdf-of.ts"

// A holder of one account, its 30,000,000 shares unchanged.
const SINGLE: ListHolder = {
  stock: "AAAA",
  name: "BUDI CONTOH",
  previous: ["30,000,000", "30.00"],
  now: ["30,000,000", "30.00"],
  accounts: [
    {
      custodian: "PT SEKURITAS SATU",
      name: "BUDI CONTOH",
      shares: ["30,000,000", "30,000,000", "0"],
    },
  ],
}

// A holder of three accounts whose counts below a million print as the
// export misread them: 441,400, 863,000 and 12,000,000 together.
const MISREAD: ListHolder = {
  stock: "BBBB",
  name: "PT MITRA SEJAHTERA\nABADI BERSAMA",
  previous: ["13,304,400", "13.30"],
  now: ["13,305,400", "13.31"],
  accounts: [
    {
      custodian: "PT SEKURITAS SATU",
      name: "PT MITRA SEJAHTERA",
      shares: ["441,4", "441,4", "0"],
    },
    {
      custodian: "PT SEKURITAS DUA",
      name: "PT MITRA SEJAHTERA",
      shares: ["863", "864", "1"],
    },
    {
      custodian: "PT BANK TIGA",
      name: "PT MITRA SEJAHTERA",
      status: "A",
      shares: ["12,000,000", "12,000,000", "0"],
    },
  ],
}

const NEW: ListHolder = {
  stock: "CCCC",
  name: "SITI CONTOH",
  previous: ["-", "-"],
  now: ["5,000,000", "5"],
  accounts: [
    {
      custodian: "PT SEKURITAS DUA",
      name: "SITI CONTOH",
      shares: ["-", "5,000,000", "-"],
    },
  ],
}

const LIST: List = {
  date: "2025-03-14",
  previousDay: "2025-03-13",
  holders: [SINGLE, MISREAD, NEW],
}

const parseWith = (
  bytes: Uint8Array,
  date = LIST.date,
  db = memoryHoldingsDb()
) =>
  parseAbove5Day(date, "sha", bytes, "2026-12-27T00:00:00Z").pipe(
    Effect.provide(db.layer),
    Effect.as(db)
  )

const holdersOf = ({ database }: ReturnType<typeof memoryHoldingsDb>) =>
  database
    .prepare(
      "SELECT stock_code, no, holder_name, scripless, percentage_hundredths AS percentage FROM above_5_holder ORDER BY no"
    )
    .all()
    .map((row) => Object.values(row))

const sharesOf = ({ database }: ReturnType<typeof memoryHoldingsDb>) =>
  database
    .prepare(
      "SELECT no, ordinal, custodian, origin, scripless FROM above_5_account ORDER BY no, ordinal"
    )
    .all()
    .map((row) => Object.values(row))

const HOLDERS = [
  ["AAAA", 1, "BUDI CONTOH", 30_000_000, 3000],
  ["BBBB", 2, "PT MITRA SEJAHTERA ABADI BERSAMA", 13_305_400, 1331],
  ["CCCC", 3, "SITI CONTOH", 5_000_000, 500],
]

// A list's page content with every border a thin filled shape, not a line.
const filledBorders = (content: string) =>
  content.replaceAll(
    /(\S+) (\S+) m (\S+) (\S+) l S/g,
    (_, x1: string, y1: string, x2: string, y2: string) => {
      const [dx, dy] = y1 === y2 ? [0, 0.5] : [0.5, 0]
      const far = (x: string, y: string) =>
        `${Number(x) + dx} ${Number(y) + dy}`
      return `${x1} ${y1} m ${x2} ${y2} l ${far(x2, y2)} l ${far(x1, y1)} l h f`
    }
  )

// A list's page content with each line of its text drawn as one string.
const oneString = (content: string) => {
  const lines = new Map<string, Array<readonly [x: number, text: string]>>()
  const SHOWN = /BT 1 0 0 1 (\S+) (\S+) Tm \/F1 2 Tf \((.*?)\) Tj ET\n/g
  const borders = content.replaceAll(
    SHOWN,
    (_, x: string, y: string, text: string) => {
      lines.set(y, [...(lines.get(y) ?? []), [Number(x), text]])
      return ""
    }
  )
  const drawn = [...lines].map(([y, texts]) => {
    const sorted = texts.sort(([a], [b]) => a - b)
    let at = sorted[0]?.[0] ?? 0
    const parts = sorted.map(([x, text]) => {
      const gap = ((at - x) / 2) * 1000
      // A character is 1 wide.
      at = x + text.replaceAll("\\", "").length
      return `${gap}(${text})`
    })
    return `BT 1 0 0 1 ${sorted[0]?.[0]} ${y} Tm /F1 2 Tf [${parts.join("")}] TJ ET\n`
  })
  return borders + drawn.join("")
}

const hex = (code: number) => `<${code.toString(16).padStart(4, "0")}>`

// LIST in a font whose codes take two bytes, its ToUnicode map naming those
// of `named` in an array.
const codedList = Effect.fnUntraced(function* (
  named: (code: number) => boolean
) {
  const count = (yield* listObjects(LIST)).length
  const font =
    `<</Type/Font/Subtype/Type0/Encoding/Identity-H/ToUnicode ${count + 1} 0 R` +
    "/DescendantFonts[<</Subtype/CIDFontType2/W[0 255 500]>>]>>"
  const codes = Array.from({ length: 95 }, (_, index) => 0x20 + index)
  const map = codes
    .filter(named)
    .map(
      (code) =>
        `1 beginbfrange ${hex(code)} ${hex(code)} [${hex(code)}] endbfrange`
    )
  const bytes = pdfOfObjects([
    ...(yield* listObjects({ ...LIST, font })),
    streamObject(map.join("\n")),
  ])
  return yield* editPdf(bytes, (content) =>
    content.replaceAll(
      /\(((?:\\.|[^\\)])*)\) Tj/g,
      (_, text: string) =>
        `<${text.replaceAll(/\\?(.)/g, (_escaped, each: string) => hex(each.charCodeAt(0)).slice(1, -1))}> Tj`
    )
  )
})

describe("a holders-above-5% list's PDF", () => {
  it.effect("parses into the holders and accounts it lists", () =>
    Effect.gen(function* () {
      const db = yield* parseWith(yield* listPdf(LIST))
      assert.deepStrictEqual(holdersOf(db), HOLDERS)
      assert.deepStrictEqual(sharesOf(db), [
        [1, 1, "PT SEKURITAS SATU", "local", 30_000_000],
        [2, 1, "PT SEKURITAS SATU", "local", 441_400],
        [2, 2, "PT SEKURITAS DUA", "local", 864_000],
        [2, 3, "PT BANK TIGA", "foreign", 12_000_000],
        [3, 1, "PT SEKURITAS DUA", "local", 5_000_000],
      ])
    })
  )

  it.effect("never stores an address", () =>
    Effect.gen(function* () {
      const { database } = yield* parseWith(yield* listPdf(LIST))
      for (const table of ["above_5_holder", "above_5_account"])
        assert.notInclude(
          JSON.stringify(database.prepare(`SELECT * FROM ${table}`).all()),
          "JL CONTOH"
        )
    })
  )

  for (const headedOnce of [false, true])
    for (const rowsAPage of [1, 2, 3])
      it.effect(
        `reads a holder split over pages of ${rowsAPage} rows, the header on ${headedOnce ? "the first" : "each"}`,
        () =>
          Effect.gen(function* () {
            const db = yield* parseWith(
              yield* listPdf({ ...LIST, headedOnce, rowsAPage })
            )
            assert.deepStrictEqual(holdersOf(db), HOLDERS)
            assert.lengthOf(sharesOf(db), 5)
          })
      )

  it.effect("reads one whose objects are packed into streams", () =>
    Effect.gen(function* () {
      const bytes = packedPdfOfObjects(yield* listObjects(LIST))
      assert.deepStrictEqual(holdersOf(yield* parseWith(bytes)), HOLDERS)
    })
  )

  it.effect("reads one saved over by its newest objects", () =>
    Effect.gen(function* () {
      const objects = yield* listObjects(LIST)
      // Object 6 is the content of the table's page.
      const old = pdfOfObjects(
        objects.map((object, index) =>
          index === 5 ? streamObject("") : object
        )
      )
      const bytes = savedOver(old, 6, objects[5] ?? "")
      assert.deepStrictEqual(holdersOf(yield* parseWith(bytes)), HOLDERS)
    })
  )

  it.effect("reads a font that names no encoding as WinAnsi", () =>
    Effect.gen(function* () {
      const font = FONT.replace("/Encoding/WinAnsiEncoding", "")
      const bytes = yield* listPdf({ ...LIST, font })
      assert.deepStrictEqual(holdersOf(yield* parseWith(bytes)), HOLDERS)
    })
  )

  const drawnOtherwise: ReadonlyArray<
    readonly [how: string, edit: (content: string) => string]
  > = [
    ["with its borders as thin filled shapes", filledBorders],
    ["with each line of a page as one string", oneString],
    [
      "without the text its clipping hides",
      (content) =>
        `${content}q 0 0 5 5 re W n BT 1 0 0 1 420 4970 Tm /F1 2 Tf (TERSEMBUNYI) Tj ET Q\n`,
    ],
  ]
  for (const [how, edit] of drawnOtherwise)
    it.effect(`reads one ${how}`, () =>
      Effect.gen(function* () {
        const plain = yield* listPdf(LIST)
        const bytes = yield* editPdf(plain, edit)
        assert.notDeepEqual(bytes, plain)
        assert.deepStrictEqual(holdersOf(yield* parseWith(bytes)), HOLDERS)
      })
    )

  it.effect("reads a font that maps its codes in arrays, if it maps all", () =>
    Effect.gen(function* () {
      const whole = yield* codedList(() => true)
      assert.deepStrictEqual(holdersOf(yield* parseWith(whole)), HOLDERS)
      const lacking = yield* codedList((code) => code !== "Z".charCodeAt(0))
      assert.deepStrictEqual(holdersOf(yield* parseWith(lacking)), HOLDERS)
      // `Jumlah Saham` has a J.
      const wrong = yield* codedList((code) => code !== "J".charCodeAt(0))
      assert.strictEqual(
        (yield* Effect.flip(parseWith(wrong))).message,
        "Page 2's text has a character its font doesn't name in column 12"
      )
    })
  )

  it.effect(
    "reads a lone count of thousands against KSEI's listed shares",
    () =>
      Effect.gen(function* () {
        const [account] = SINGLE.accounts
        const holders: ReadonlyArray<ListHolder> = [
          {
            ...SINGLE,
            previous: ["863", "14.38"],
            now: ["863", "14.38"],
            accounts:
              account === undefined
                ? []
                : [{ ...account, shares: ["863", "863", "0"] }],
          },
        ]
        const bytes = yield* listPdf({ ...LIST, holders })
        assert.include(
          (yield* Effect.flip(parseWith(bytes))).message,
          "no parsed investor-type report or KSEI month"
        )
        const db = memoryHoldingsDb()
        db.database.exec(
          "INSERT INTO ksei_stock_month VALUES ('2025-02-28', 'AAAA', 6000000, 100, 6000000), ('2025-03-28', 'AAAA', 6000, 100, 6000)"
        )
        yield* parseWith(bytes, LIST.date, db)
        assert.deepStrictEqual(holdersOf(db), [
          ["AAAA", 1, "BUDI CONTOH", 863_000, 1438],
        ])
      })
  )

  const [account] = SINGLE.accounts
  const broken = (change: Partial<NonNullable<typeof account>>): List => ({
    ...LIST,
    holders:
      account === undefined
        ? []
        : [{ ...SINGLE, accounts: [{ ...account, ...change }] }],
  })

  const at = (x: number, y: number, text: string) =>
    `BT 1 0 0 1 ${x} ${y} Tm /F1 1 Tf (${text}) Tj ET\n`
  // Each edits a page with text of size 1, whose characters are 0.5 wide in
  // columns of 100. The table is from y 5000 down, its first data row at 4976.
  const misdrawn: ReadonlyArray<{
    readonly what: string
    readonly edit: (content: string) => string
    readonly reason: string
  }> = [
    {
      what: "an address over the border into the nationality",
      edit: (content) =>
        content.replaceAll(
          `711 4974 Tm /F1 1 Tf (${ADDRESS}`,
          `$&${"X".repeat(200)}`
        ),
      reason: "Page 2's text crosses its border in column 8",
    },
    {
      what: "an address whose next word is in the nationality's cell",
      edit: (content) =>
        content.replaceAll(
          `711 4974 Tm /F1 1 Tf (${ADDRESS}`,
          `$&${"X".repeat(198 - ADDRESS.length)} JAKARTA`
        ),
      reason: "Page 2 has an address that runs on into column 9",
    },
    {
      what: "an account's name over the border into its address",
      edit: (content) => content + at(590, 4970, "X".repeat(50)),
      reason: "Page 2's text crosses its border in column 6",
    },
    {
      what: "text over its table",
      edit: (content) => content + at(411, 5010, "CATATAN"),
      reason: "Page 2 has text outside its table",
    },
    {
      what: "text under its table",
      edit: (content) => content + at(411, 4910, "CATATAN"),
      reason: "Page 2 has text outside its table",
    },
    {
      what: "a curve, which may clip its text",
      edit: (content) => `${content}0 0 m 0 9 9 9 9 0 c h W n\n`,
      reason: "A page of the PDF draws a curve",
    },
  ]
  for (const { what, edit, reason } of misdrawn)
    it.effect(`refuses a list with ${what}`, () =>
      Effect.gen(function* () {
        const bytes = yield* editPdf(
          yield* listPdf({ ...LIST, size: 1 }),
          (content) => (content.includes("Surat") ? content : edit(content))
        )
        assert.strictEqual(
          (yield* Effect.flip(parseWith(bytes))).message,
          reason
        )
      })
    )

  const refused: ReadonlyArray<{
    readonly what: string
    readonly list: List
    readonly reason: string
  }> = [
    {
      what: "of another day",
      list: { ...LIST, date: "2025-03-17", previousDay: "2025-03-14" },
      reason: "The title is dated 2025-03-17, not 2025-03-14",
    },
    {
      what: "whose header names another trading day before it",
      list: { ...LIST, previousDay: "2025-03-12" },
      reason:
        "The header names 2025-03-12 as the trading day before 2025-03-14",
    },
    {
      what: "with no legend, which may be cut short",
      list: { ...LIST, legend: [] },
      reason: "The PDF's table ends without its legend",
    },
    {
      what: "with a column too many",
      list: { ...LIST, borders: 20 },
      reason: "Page 2's table has 20 column borders, not 19",
    },
    {
      what: "with another title",
      list: { ...LIST, title: "LAPORAN LAIN" },
      reason: "The PDF's table has no title",
    },
    {
      what: "with a Status that is neither, unquoted",
      list: broken({ status: ADDRESS }),
      reason: "AAAA … (row 1)'s Status (Lokal/Asing) (K) is neither L nor A: …",
    },
    {
      what: "with a share count that is none, unquoted",
      list: broken({ shares: ["30,000,000", ADDRESS, "0"] }),
      reason: "AAAA … (row 1)'s Jumlah Saham (O) isn't a share count: …",
    },
    {
      what: "whose accounts don't sum to their holder's shares",
      list: broken({ shares: ["30,000,000", "29,000,000", "0"] }),
      reason:
        "AAAA … (row 1)'s Saham Gabungan Per Investor (P) is no sum of its accounts' shares in any reading",
    },
  ]
  for (const { what, list, reason } of refused)
    it.effect(`refuses a list ${what}`, () =>
      Effect.gen(function* () {
        const { message } = yield* Effect.flip(parseWith(yield* listPdf(list)))
        assert.strictEqual(message, reason)
      })
    )

  it.effect("names its day even when its table can't be read", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* above5PdfDay(yield* listPdf({ ...LIST, borders: 21 })),
        LIST.date
      )
    })
  )

  it.effect("takes a 2023 list's word for the trading day before it", () =>
    Effect.gen(function* () {
      const list = { ...LIST, date: "2023-12-07", previousDay: "2023-12-06" }
      const db = yield* parseWith(yield* listPdf(list), list.date)
      assert.lengthOf(holdersOf(db), 3)
      const later = yield* listPdf({ ...list, previousDay: "2023-12-08" })
      assert.strictEqual(
        (yield* Effect.flip(parseWith(later, list.date))).message,
        "The header names 2023-12-08 as the trading day before 2023-12-07"
      )
    })
  )
})
