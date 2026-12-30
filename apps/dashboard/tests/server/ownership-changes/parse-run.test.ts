import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { CATEGORY_RULES } from "@/server/disclosures/disclosure-category"
import { MAX_ATTACHMENT_RUNS } from "@/server/ownership-changes/attachment-text"
import { MAX_CHANGES_PER_RUN } from "@/server/ownership-changes/parse-run"

import { pathOf, replyOf } from "../disclosures/fake-idx.ts"
import { movedAsRead } from "../disclosures/moved-copy.ts"
import { pdfOf } from "../holdings/pdf-of.ts"
import { recorded } from "./fake-workers-ai.ts"
import { fixtureText } from "./attachment-pdf.ts"
import { changeOf, changesWorld } from "./world.ts"

const VERSION = "rules/1+gpt-oss-120b/1"

// What the probe's replies cost: their neurons at $0.011 for 1,000, in
// ticks of 1e-10 USD (their cost_in_usd_ticks).
const HMSP_TICKS = 3_505_484
const ASHA_TICKS = 7_495_974
const BBKP_TICKS = 10_776_967
// SPMA's, 150 neurons.
const SPMA_TICKS = 16_500_000

// An answer of one holder of `before` and `after` shares, `sold` sold.
const answered = (before: number, after: number, sold: number) =>
  JSON.stringify({
    reports: [
      {
        holder: "Santoso",
        stock_code: "SPMA",
        is_director_or_commissioner: null,
        shares_before: before,
        shares_after: after,
        voting_pct_before: null,
        voting_pct_after: null,
        transactions: [
          {
            kind: "sell",
            ownership: "indirect",
            shares: sold,
            price_rp: 146,
            date: "2026-10-21",
            purpose: null,
          },
        ],
      },
    ],
  })

describe("the ownership-change parse run, by rules", () => {
  it.effect(
    "reads IDX's e-reporting form into its holders' rows, asking Workers AI nothing",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("JSMR"))
        yield* w.archive()

        const result = yield* w.parse

        assert.deepInclude(result, {
          outcome: "complete",
          changesParsed: 1,
          changesNotAddingUp: 0,
          changesFailed: 0,
          changesWaiting: 0,
          costTicks: 0,
          failures: [],
          more: false,
          error: null,
        })
        assert.deepStrictEqual(w.changes(), [
          {
            stock_code: "JSMR",
            day: "2026-11-24",
            published_at: "2026-11-24T03:15:00.000Z",
            path: pathOf("jsmr.pdf"),
            adds_up: 1,
            parser_version: VERSION,
          },
        ])
        // Once, though the form repeats it in English.
        assert.deepStrictEqual(w.holders("JSMR"), [
          {
            number: 1,
            holder: "Mohamad Agus Setiawan",
            holder_key: "AGUS MOHAMAD SETIAWAN",
            director_or_commissioner: 1,
            shares_before: 161_300,
            shares_after: 260_300,
            percent_before: 0.00222,
            percent_after: 0.003586,
            adds_up: 1,
          },
        ])
        assert.deepStrictEqual(
          w.transactions("JSMR").map((row) => Object.values(row)),
          [
            [
              1,
              1,
              "buy",
              "direct",
              80_000,
              4173.325,
              "2023-10-31",
              "Investasi",
            ],
            [1, 2, "buy", "direct", 10_000, 4190, "2023-11-01", "Investasi"],
            [1, 3, "buy", "direct", 9000, 4180, "2023-11-02", "Investasi"],
          ]
        )
        assert.deepStrictEqual(w.reads(), [
          {
            stock_code: "JSMR",
            outcome: "parsed",
            message: null,
            parser_version: VERSION,
            cost_ticks: 0,
          },
        ])
        assert.deepStrictEqual(w.ai.requests, [])
        assert.deepStrictEqual(w.spend(), [])
      })
  )

  it.effect("reads the e-reporting form's label: value template", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("BBKP"))
      yield* w.archive()

      assert.deepInclude(yield* w.parse, { changesParsed: 1, costTicks: 0 })
      assert.deepInclude(w.holders("BBKP")[0], {
        holder: "Widodo Suryadi",
        director_or_commissioner: 1,
        shares_before: 0,
        shares_after: 1_000_000,
        percent_after: 0.000538,
        adds_up: 1,
      })
      assert.deepStrictEqual(
        w.transactions("BBKP").map((row) => Object.values(row)),
        [[1, 1, "buy", "direct", 1_000_000, 50, "2026-06-30", "Investasi"]]
      )
      assert.deepStrictEqual(w.ai.requests, [])
    })
  )

  it.effect(
    "reads an AKSes form, whose one file isn't listed as main, its dates wrapped over lines",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publishAkses(changeOf("UVCR"))
        yield* w.archive()

        assert.deepInclude(yield* w.parse, {
          outcome: "complete",
          changesParsed: 1,
        })
        assert.deepStrictEqual(w.holders("UVCR"), [
          {
            number: 1,
            holder: "TRIMEGAH SUMBER MAS",
            holder_key: "MAS SUMBER TRIMEGAH",
            director_or_commissioner: 0,
            shares_before: 862_057_467,
            shares_after: 824_557_467,
            percent_before: 43.1,
            percent_after: 41.22,
            adds_up: 1,
          },
        ])
        // Its purpose wraps over lines that hold no piece of the date.
        assert.deepStrictEqual(
          w.transactions("UVCR").map((row) => Object.values(row)),
          [
            [
              1,
              1,
              "sell",
              "direct",
              37_500_000,
              113,
              "2025-12-02",
              "Keperluan Investasi dan Internal Perusahaan",
            ],
          ]
        )
        assert.deepStrictEqual(w.ai.requests, [])
      })
  )

  it.effect(
    "reads an AKSes repo as other, its status wrapped off its row, no price, and its purpose wrapped with its date",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publishAkses(changeOf("ASRI"))
        yield* w.archive()

        assert.deepInclude(yield* w.parse, {
          changesParsed: 1,
          changesNotAddingUp: 0,
        })
        assert.deepStrictEqual(
          w.transactions("ASRI").map((row) => Object.values(row)),
          [
            [
              1,
              1,
              "other",
              "indirect",
              342_987_900,
              null,
              "2025-12-09",
              "Penambahan Fasilitas Repo",
            ],
          ]
        )
      })
  )

  it.effect(
    "reads each field wrapped onto the lines after it whole, in either form",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("JSMR"))
        w.publishAkses(changeOf("UVCR"))
        w.file(
          "jsmr.pdf",
          fixtureText("jsmr")
            .replace(
              "Nama Pemegang Saham  Mohamad Agus Setiawan",
              "Nama Pemegang Saham  Mohamad Agus\nSetiawan"
            )
            .replace(
              "Tujuan Transaksi  Investasi",
              "Tujuan Transaksi  Investasi\nJangka Panjang"
            )
        )
        w.file(
          "uvcr.pdf",
          fixtureText("uvcr").replace(
            "Nama (sesuai SID)  : TRIMEGAH SUMBER MAS",
            "Nama (sesuai SID)  : TRIMEGAH\nSUMBER MAS"
          )
        )
        yield* w.archive()

        assert.deepInclude(yield* w.parse, { changesParsed: 2 })
        assert.deepInclude(w.holders("JSMR")[0], {
          holder: "Mohamad Agus Setiawan",
          holder_key: "AGUS MOHAMAD SETIAWAN",
        })
        assert.deepInclude(w.transactions("JSMR")[0], {
          purpose: "Investasi Jangka Panjang",
        })
        assert.deepInclude(w.holders("UVCR")[0], {
          holder: "TRIMEGAH SUMBER MAS",
          holder_key: "MAS SUMBER TRIMEGAH",
        })
        assert.deepStrictEqual(w.ai.requests, [])
      })
  )

  it.effect(
    "sends a form whose last field is missing to Workers AI, past telling where its fields end",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("JSMR"))
        w.publishAkses(changeOf("UVCR"))
        w.file(
          "jsmr.pdf",
          fixtureText("jsmr").replace(
            "Status Kepemilikan Saham  Langsung\n",
            ""
          )
        )
        w.file(
          "uvcr.pdf",
          fixtureText("uvcr").replace(
            "Hak Suara Setelah Transaksi  : 41,22%\n",
            ""
          )
        )
        yield* w.archive()

        yield* w.parse
        assert.strictEqual(w.ai.requests.length, 2)
      })
  )

  it.effect(
    "reads each form's last field wrapped onto the next line or page, up to what follows its fields",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publishAkses(changeOf("ASRI"))
        w.publishAkses(changeOf("ASRP", { number: "LK/ASRP" }))
        w.publish(changeOf("JSMR"))
        w.publish(changeOf("JSMP", { number: "LK/JSMP" }))
        // Codex's probe: the value after the colon, on the next line.
        w.file(
          "asri.pdf",
          formWith(
            "asri",
            "Hak Suara Setelah Transaksi  : 6,27%",
            "Hak Suara Setelah Transaksi  :\n6,27%"
          )
        )
        w.file(
          "asrp.pdf",
          formWith(
            "asri",
            "Hak Suara Setelah Transaksi  : 6,27%",
            "Hak Suara Setelah Transaksi  :\n\n--- page ---\n\n6,27%"
          )
        )
        w.file(
          "jsmr.pdf",
          formWith(
            "jsmr",
            "Status Kepemilikan Saham  Langsung",
            "Status Kepemilikan Saham\nLangsung"
          )
        )
        w.file(
          "jsmp.pdf",
          formWith(
            "jsmr",
            "Status Kepemilikan Saham  Langsung",
            "Status Kepemilikan Saham\n\n--- page ---\n\nLangsung"
          )
        )
        yield* w.archive()

        assert.deepInclude(yield* w.parse, { changesParsed: 4 })
        for (const stock of ["ASRI", "ASRP"])
          assert.deepInclude(w.holders(stock)[0], { percent_after: 6.27 })
        for (const stock of ["JSMR", "JSMP"])
          assert.deepStrictEqual(
            w.transactions(stock).map(({ ownership }) => ownership),
            ["direct", "direct", "direct"]
          )
        assert.deepStrictEqual(w.ai.requests, [])
      })
  )

  it.effect(
    "sends a form whose figure is blank, or whose fields run on to no end, to Workers AI",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        const forms = {
          // A figure each form always states, left blank.
          UVCR: formWith(
            "uvcr",
            "Hak Suara Setelah Transaksi  : 41,22%",
            "Hak Suara Setelah Transaksi  :"
          ),
          JSMR: formWith(
            "jsmr",
            "Persentase Saham Sesudah Transaksi  0,003586%",
            "Persentase Saham Sesudah Transaksi"
          ),
          // Nothing after the last field to tell where it ends.
          JSMP: formWith("jsmr", "Demikian untuk diketahui.\n", ""),
        }
        for (const [stock, text] of Object.entries(forms)) {
          const change = changeOf(stock, { number: `LK/${stock}` })
          if (stock === "UVCR") w.publishAkses(change)
          else w.publish(change)
          w.file(`${stock.toLowerCase()}.pdf`, text)
        }
        yield* w.archive()

        yield* w.parse
        assert.strictEqual(w.ai.requests.length, 3)
      })
  )

  it.effect("takes an other transaction either way", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("TRIS"))
      yield* w.archive()

      assert.deepInclude(yield* w.parse, {
        changesParsed: 1,
        changesNotAddingUp: 0,
      })
      assert.deepInclude(w.changes()[0], { adds_up: 1 })
      assert.deepInclude(w.transactions("TRIS")[0], {
        kind: "other",
        shares: 1_000_000_000,
        purpose: "Penyelesaian atas hutang dividen dalam bentuk saham",
      })
    })
  )

  it.effect("keeps the rows of a disclosure that doesn't add up, marked", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      // The form shows 4,615 shares bought, where before and after differ
      // by 461,500.
      w.publishAkses(changeOf("BJTM"))
      yield* w.archive()

      assert.deepInclude(yield* w.parse, {
        outcome: "complete",
        changesParsed: 1,
        changesNotAddingUp: 1,
        changesFailed: 0,
      })
      assert.deepInclude(w.changes()[0], { stock_code: "BJTM", adds_up: 0 })
      assert.deepInclude(w.holders("BJTM")[0], {
        shares_before: 1_397_100,
        shares_after: 1_858_600,
        adds_up: 0,
      })
      assert.deepInclude(w.transactions("BJTM")[0], {
        shares: 4615,
        date: "2025-12-16",
        purpose: "Investasi",
      })
    })
  )

  it.effect("marks a date that isn't real, or is after the disclosure's", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("JSMR"))
      w.publish(changeOf("JSMF", { number: "LK/JSMF" }))
      w.file(
        "jsmr.pdf",
        fixtureText("jsmr").replace("01 November 2023", "30 Februari 2023")
      )
      w.file(
        "jsmf.pdf",
        fixtureText("jsmr").replace("01 November 2023", "25 November 2026")
      )
      yield* w.archive()

      assert.deepInclude(yield* w.parse, { changesNotAddingUp: 2 })
      assert.deepStrictEqual(
        w.changes().map(({ adds_up }) => adds_up),
        [0, 0]
      )
    })
  )

  it.effect(
    "sends an e-reporting form with a transaction line its rules can't read to Workers AI",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("JSMR"))
        w.file(
          "jsmr.pdf",
          formWith(
            "jsmr",
            "Pembelian  4.190  01 November 2023  10.000",
            "Pembelian  01 November 2023  10.000"
          )
        )
        yield* w.archive()

        yield* w.parse
        assert.strictEqual(w.ai.requests.length, 1)
        assert.deepStrictEqual(w.transactions("JSMR"), [])
      })
  )
})

// `name`'s fixture with `from` replaced by `to`.
const formWith = (name: string, from: string, to: string) => {
  const text = fixtureText(name)
  assert.include(text, from)
  return text.replace(from, to)
}

// BJTM's AKSes table rows, placed as the real PDF's (fixtures/bjtm.txt).
const BJTM_ROWS = [
  "@674.2 409.4:Saham  493.2:16-Des-",
  "@669 47.4:Pembelian  98:Tidak  147.9:Langsung  200:-  244.1:-  306.2:-  " +
    "361.9:4.615,00  453.9:540,00  535.8:Investasi",
  "@663.7 409.4:Biasa  493.2:2025",
].join("\n")

const BJTM_ROW = [[1, 1, "buy", "direct", 4615, 540, "2025-12-16", "Investasi"]]

// A value stated in a form that its field's rule can't read: one per field
// the answer carries, in each reader.
const UNREADABLE_VALUES: ReadonlyArray<{
  readonly reader: string
  readonly stock: string
  readonly akses: boolean
  readonly from: string
  readonly to: string
}> = [
  ...(
    [
      [
        "date, Codex's probe",
        "Tanggal Transaksi: 30 Juni 2026",
        "Tanggal Transaksi: 31/10/2023",
      ],
      ["price", "Harga Transaksi: 50", "Harga Transaksi: Rp50"],
      [
        "shares",
        "Jumlah Saham yang ditransaksikan: 1.000.000",
        "Jumlah Saham yang ditransaksikan: satu juta",
      ],
      ["kind", "Jenis Transaksi: Pembelian", "Jenis Transaksi: Beli/Jual"],
      [
        "ownership",
        "Status Kepemilikan Saham: Langsung",
        "Status Kepemilikan Saham: Langsung dan Tidak Langsung",
      ],
      [
        "%",
        "Persentase Saham Sesudah Transaksi: 0,000538%",
        "Persentase Saham Sesudah Transaksi: < 0,001%",
      ],
      [
        "shares before",
        "Jumlah Saham Sebelum Transaksi: 0",
        "Jumlah Saham Sebelum Transaksi: nihil",
      ],
      [
        "no shares beside its kind",
        "Jumlah Saham yang ditransaksikan: 1.000.000",
        "Jumlah Saham yang ditransaksikan: -",
      ],
      [
        "a Kategori of no known list",
        "Kategori: Direksi",
        "Kategori: Pengurus",
      ],
      // Codex's probes: a transaction field missing, the others there, so
      // never read as one stated as none.
      [
        "no Tanggal Transaksi, Codex's probe",
        "Tanggal Transaksi: 30 Juni 2026\n",
        "",
      ],
      ["no Harga Transaksi, Codex's probe", "Harga Transaksi: 50\n", ""],
      ["no Jenis Transaksi", "Jenis Transaksi: Pembelian\n", ""],
      [
        "no Jumlah Saham yang ditransaksikan",
        "Jumlah Saham yang ditransaksikan: 1.000.000\n",
        "",
      ],
    ] as const
  ).map(([value, from, to]) => ({
    reader: `label: value, ${value}`,
    stock: "BBKP",
    akses: false,
    from,
    to,
  })),
  ...(
    [
      [
        "shares after",
        "Jumlah Saham Setelah Transaksi  260.300",
        "Jumlah Saham Setelah Transaksi  260.300 lembar",
      ],
      [
        "%",
        "Persentase Saham Sebelum Transaksi  0,00222%%",
        "Persentase Saham Sebelum Transaksi  0.00222 persen",
      ],
      [
        "ownership",
        "Status Kepemilikan Saham  Langsung",
        "Status Kepemilikan Saham  Lgs.",
      ],
      [
        "the table's price",
        "Pembelian  4.190  01 November 2023  10.000",
        "Pembelian  Rp4.190  01 November 2023  10.000",
      ],
      [
        "the table's shares",
        "Pembelian  4.190  01 November 2023  10.000",
        "Pembelian  4.190  01 November 2023  10 ribu",
      ],
    ] as const
  ).map(([value, from, to]) => ({
    reader: `e-reporting, ${value}`,
    stock: "JSMR",
    akses: false,
    from,
    to,
  })),
  ...(
    [
      [
        "shares before",
        "Jumlah Saham Sebelum Transaksi  : 862.057.467,00 Unit",
        "Jumlah Saham Sebelum Transaksi  : 862.057.467,00 Lembar",
      ],
      [
        "%",
        "Hak Suara Sebelum Transaksi  : 43,10%",
        "Hak Suara Sebelum Transaksi  : 43,10 persen",
      ],
      [
        "director or commissioner",
        "Anggota Direksi/Dewan Komisaris  : Tidak",
        "Anggota Direksi/Dewan Komisaris  : Bukan",
      ],
    ] as const
  ).map(([value, from, to]) => ({
    reader: `AKSes, ${value}`,
    stock: "UVCR",
    akses: true,
    from,
    to,
  })),
]

describe("an ownership change stored before pointers", () => {
  it.effect(
    "is read whole when the migration moves it as the run reads it",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("BBKP"))
        yield* w.archive()
        movedAsRead(w.bucket, w.db, "bbkp.pdf")

        assert.deepInclude(yield* w.parse, {
          changesParsed: 1,
          changesFailed: 0,
        })
        assert.deepInclude(w.holders("BBKP")[0], {
          holder: "Widodo Suryadi",
          shares_after: 1_000_000,
        })
      })
  )
})

describe("the ownership-change parse run, by every stated value", () => {
  for (const { reader, stock, akses, from, to } of UNREADABLE_VALUES)
    it.effect(
      `sends a form whose value its rules can't read to Workers AI: ${reader}`,
      () =>
        Effect.gen(function* () {
          const w = changesWorld()
          const name = stock.toLowerCase()
          if (akses) w.publishAkses(changeOf(stock))
          else w.publish(changeOf(stock))
          w.file(`${name}.pdf`, formWith(name, from, to))
          yield* w.archive()

          yield* w.parse
          assert.strictEqual(w.ai.requests.length, 1)
          assert.deepStrictEqual(w.transactions(stock), [])
        })
    )

  it.effect(
    "reads AKSes's director or commissioner as Ya, Tidak or none, Jabatan wrapped onto its line",
    () =>
      Effect.gen(function* () {
        const flag = (stated: string) =>
          Effect.gen(function* () {
            const w = changesWorld()
            w.publishAkses(changeOf("UVCR"))
            w.file(
              "uvcr.pdf",
              formWith(
                "uvcr",
                "Anggota Direksi/Dewan Komisaris  : Tidak\nJabatan  :",
                `Anggota Direksi/Dewan Komisaris  : ${stated}`
              )
            )
            yield* w.archive()
            yield* w.parse
            assert.deepStrictEqual(w.ai.requests, [])
            return w.holders("UVCR")[0]?.director_or_commissioner
          })

        // As a real AKSes form wraps it.
        assert.strictEqual(yield* flag("Tidak  Jabatan  :"), 0)
        assert.strictEqual(yield* flag("Ya  Jabatan  : Direksi"), 1)
        assert.strictEqual(yield* flag("Ya\nJabatan  : Direksi"), 1)
        assert.strictEqual(yield* flag("-\nJabatan  :"), null)
      })
  )

  it.effect(
    "reads the e-reporting Kategori as a director or commissioner, another category, or none",
    () =>
      Effect.gen(function* () {
        const flag = (stated: string) =>
          Effect.gen(function* () {
            const w = changesWorld()
            w.publish(changeOf("BBKP"))
            w.file(
              "bbkp.pdf",
              formWith("bbkp", "Kategori: Direksi", `Kategori:${stated}`)
            )
            yield* w.archive()
            yield* w.parse
            assert.deepStrictEqual(w.ai.requests, [])
            return w.holders("BBKP")[0]?.director_or_commissioner
          })

        assert.strictEqual(yield* flag(" Direksi"), 1)
        assert.strictEqual(yield* flag(" Komisaris"), 1)
        assert.strictEqual(yield* flag(" Dewan Komisaris"), 1)
        assert.strictEqual(yield* flag(" Termasuk >5%"), 0)
        assert.strictEqual(yield* flag(" Pemegang Saham"), 0)
        // Codex's probe: stated as none, so unknown, never not one.
        assert.strictEqual(yield* flag(""), null)
        assert.strictEqual(yield* flag(" -"), null)
        assert.strictEqual(yield* flag(" Tidak Ada"), null)
      })
  )

  it.effect(
    "reads a label: value form with none of the four transaction fields as no transaction, as a real form (erep/21) is",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("BBKP"))
        w.file(
          "bbkp.pdf",
          formWith(
            "bbkp",
            "Jenis Transaksi: Pembelian\nHarga Transaksi: 50\n" +
              "Tanggal Transaksi: 30 Juni 2026\n" +
              "Jumlah Saham yang ditransaksikan: 1.000.000\n",
            ""
          )
        )
        yield* w.archive()

        assert.deepInclude(yield* w.parse, { changesParsed: 1, costTicks: 0 })
        assert.deepInclude(w.holders("BBKP")[0], {
          holder: "Widodo Suryadi",
          shares_after: 1_000_000,
        })
        assert.deepStrictEqual(w.transactions("BBKP"), [])
        assert.deepStrictEqual(w.ai.requests, [])
      })
  )

  it.effect("reads a value stated as Tidak Ada as none", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("BBKP"))
      w.file(
        "bbkp.pdf",
        formWith("bbkp", "Harga Transaksi: 50", "Harga Transaksi: Tidak Ada")
      )
      yield* w.archive()

      assert.deepInclude(yield* w.parse, { changesParsed: 1, costTicks: 0 })
      assert.deepStrictEqual(
        w.transactions("BBKP").map((row) => Object.values(row)),
        [[1, 1, "buy", "direct", 1_000_000, null, "2026-06-30", "Investasi"]]
      )
    })
  )
})

describe("the ownership-change parse run, by the AKSes table's columns", () => {
  // BJTM's AKSes form, its table's rows as `rows`.
  const bjtmRead = (rows: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publishAkses(changeOf("BJTM"))
      w.file("bjtm.pdf", formWith("bjtm", BJTM_ROWS, rows.join("\n")))
      yield* w.archive()
      yield* w.parse
      return w
    })

  it.effect(
    "reads the price past a classification cell on the row's line, Codex's first probe",
    () =>
      Effect.gen(function* () {
        const w = yield* bjtmRead([
          "@674.2 493.2:16-Des-",
          "@669 47.4:Pembelian  98:Tidak  147.9:Langsung  200:-  244.1:-  " +
            "306.2:-  361.9:4.615,00  409.4:Saham  453.9:540,00  535.8:Investasi",
          "@663.7 409.4:Biasa  493.2:2025",
        ])

        assert.deepStrictEqual(
          w.transactions("BJTM").map((row) => Object.values(row)),
          BJTM_ROW
        )
        assert.deepStrictEqual(w.ai.requests, [])
      })
  )

  it.effect(
    "reads a date written whole in its cell, apart from the purpose, Codex's second probe",
    () =>
      Effect.gen(function* () {
        const w = yield* bjtmRead([
          "@674.2 409.4:Saham",
          "@669 47.4:Pembelian  98:Tidak  147.9:Langsung  200:-  244.1:-  " +
            "306.2:-  361.9:4.615,00  453.9:540,00  493.2:16-Des-2025  " +
            "535.8:Investasi",
          "@663.7 409.4:Biasa",
        ])

        assert.deepStrictEqual(
          w.transactions("BJTM").map((row) => Object.values(row)),
          BJTM_ROW
        )
        assert.deepStrictEqual(w.ai.requests, [])
      })
  )

  it.effect(
    "reads each row of a table whose classification wraps onto lines of its own",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publishAkses(changeOf("BJTM"))
        // A real form's table: its second row's classification, "Saham
        // dengan hak suara multiple", wraps over five lines, "hak" on the
        // row's line.
        const table = fixtureText("bjtm").replace(
          /@737\.8[\s\S]*?Keterangan Pengendali {2}339\.9:: Tidak/,
          [
            "@737.8 231.3:Jumlah EBE",
            "@731.8 189.7:Nama  287.9:Batas Akhir",
            "@725.8 40.7:Jenis  90.8:Repurchase  138.8:Status  231.3:yang belum  " +
              "340.1:Jumlah Saham  398.4:Klasifikasi  444.7:Harga  489:Tanggal  " +
              "530.1:Tujuan",
            "@719.8 189.7:Pemilik  287.9:Periode",
            "@713.8 40.7:Transaksi  90.8:Agreement  138.8:Kepemilikan  " +
              "231.3:dilaksanakan  340.1:(Unit)  398.4:Saham  444.7:(Rp)  " +
              "489:Transaksi  530.1:Transaksi",
            "@707.8 189.7:Langsung  287.9:Pelaksanaan",
            "@701.8 231.3:(Unit)",
            "@674.2 495.8:28-",
            "@669 405.2:Saham",
            "@663.7 47.4:Pembelian  97.5:Tidak  145.5:Langsung  196.4:-  238:-  " +
              "294.6:-  346.8:43.900,00  451.5:1.400,00  495.8:Nov-  536.9:Investasi",
            "@658.5 405.2:Biasa",
            "@653.2 495.8:2025",
            "@624.7 405.2:Saham",
            "@614.2 405.2:dengan  495.8:01-",
            "@603.7 47.4:Pembelian  97.5:Tidak  145.5:Langsung  196.4:-  238:-  " +
              "294.6:-  346.8:1.385.100,00  405.2:hak  451.5:1.400,00  " +
              "495.8:Des-  536.9:investasi",
            "@593.2 405.2:suara  495.8:2025",
            "@582.7 405.2:multiple",
            "@505.8 62.4:Keterangan Pengendali  339.9:: Tidak",
          ].join("\n")
        )
        assert.notStrictEqual(table, fixtureText("bjtm"))
        w.file("bjtm.pdf", table)
        yield* w.archive()

        assert.deepInclude(yield* w.parse, { changesParsed: 1 })
        assert.deepStrictEqual(
          w.transactions("BJTM").map((row) => Object.values(row)),
          [
            [1, 1, "buy", "direct", 43_900, 1400, "2025-11-28", "Investasi"],
            [1, 2, "buy", "direct", 1_385_100, 1400, "2025-12-01", "investasi"],
          ]
        )
        assert.deepStrictEqual(w.ai.requests, [])
      })
  )

  it.effect(
    "reads a row cut by a page, its cells going on under the next page's header",
    () =>
      Effect.gen(function* () {
        const header = fixtureText("bjtm")
          .split("\n")
          .filter((line) => /^@7[0-3]\d\.\d /.test(line))
        assert.lengthOf(header, 7)
        const w = yield* bjtmRead([
          BJTM_ROWS,
          "@114.7 47.4:Penjualan  98:Tidak  147.9:Langsung  200:-  244.1:-  " +
            "306.2:-  361.9:400.000,00  409.4:Saham  453.9:88,00  " +
            "493.2:30-Des-  535.8:Investasi",
          "",
          "--- page ---",
          "",
          ...header,
          "@674.2 409.4:Biasa  493.2:2025",
        ])

        assert.deepStrictEqual(
          w.transactions("BJTM").map((row) => Object.values(row)),
          [
            ...BJTM_ROW,
            [1, 2, "sell", "direct", 400_000, 88, "2025-12-30", "Investasi"],
          ]
        )
        assert.deepStrictEqual(w.ai.requests, [])
      })
  )

  it.effect("reads a kind wrapped over the row's lines as other", () =>
    Effect.gen(function* () {
      const w = yield* bjtmRead([
        "@674.2 47.4:Pelaksanaan  409.4:Saham  493.2:16-Des-",
        "@669 47.4:(exercise) Efek  98:Tidak  147.9:Langsung  200:-  " +
          "244.1:-  306.2:-  361.9:4.615,00  453.9:540,00  535.8:Investasi",
        "@663.7 47.4:Bersifat Ekuitas  409.4:Biasa  493.2:2025",
      ])

      assert.deepStrictEqual(
        w.transactions("BJTM").map((row) => Object.values(row)),
        [[1, 1, "other", "direct", 4615, 540, "2025-12-16", "Investasi"]]
      )
    })
  )

  it.effect(
    "sends a form with a run under none of the table's columns to Workers AI",
    () =>
      Effect.gen(function* () {
        const w = yield* bjtmRead([
          "@674.2 409.4:Saham  493.2:16-Des-",
          "@669 20:1.  47.4:Pembelian  98:Tidak  147.9:Langsung  200:-  " +
            "244.1:-  306.2:-  361.9:4.615,00  453.9:540,00  535.8:Investasi",
          "@663.7 409.4:Biasa  493.2:2025",
        ])

        assert.strictEqual(w.ai.requests.length, 1)
        assert.deepStrictEqual(w.transactions("BJTM"), [])
      })
  )

  it.effect(
    "sends a form with a row whose date doesn't read to Workers AI, never storing it half-read",
    () =>
      Effect.gen(function* () {
        const w = yield* bjtmRead([
          "@674.2 409.4:Saham",
          "@669 47.4:Pembelian  98:Tidak  147.9:Langsung  200:-  244.1:-  " +
            "306.2:-  361.9:4.615,00  453.9:540,00  535.8:Investasi",
          "@663.7 409.4:Biasa",
        ])

        assert.strictEqual(w.ai.requests.length, 1)
        assert.deepStrictEqual(w.transactions("BJTM"), [])
      })
  )
})

describe("the ownership-change parse run, by Workers AI", () => {
  it.effect(
    "sends another layout's text to Workers AI, with the approved model, prompt and schema",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("ASHA"))
        w.ai.replies.set("asha", recorded("asha"))
        yield* w.archive()

        yield* w.parse

        assert.strictEqual(w.ai.requests.length, 1)
        const [request] = w.ai.requests
        const content = request?.messages[0]?.content ?? ""
        assert.isTrue(
          content.startsWith(
            "This is an Indonesian report of ownership or change of ownership"
          )
        )
        assert.include(content, " Answer every date as YYYY-MM-DD.\n\n---\n")
        assert.isTrue(content.endsWith(fixtureText("asha")))
        assert.deepInclude(request?.response_format.json_schema, {
          name: "ownership_change",
          strict: true,
        })
        assert.deepStrictEqual(w.spend(), [
          {
            day: "2026-12-01",
            path: pathOf("asha.pdf"),
            parser_version: VERSION,
            cost_ticks: ASHA_TICKS,
          },
        ])
      })
  )

  it.effect("stores the rows Workers AI reads, checked by the rules", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("ASHA"))
      // ASHA's letter, answered as if it held BBKP's figures.
      w.ai.replies.set("asha", recorded("bbkp"))
      yield* w.archive()

      assert.deepInclude(yield* w.parse, {
        outcome: "complete",
        changesParsed: 1,
        changesNotAddingUp: 0,
        costTicks: BBKP_TICKS,
      })
      assert.deepInclude(w.holders("ASHA")[0], {
        holder: "Widodo Suryadi",
        shares_before: 0,
        shares_after: 1_000_000,
        adds_up: 1,
      })
      assert.deepInclude(w.reads()[0], {
        outcome: "parsed",
        cost_ticks: BBKP_TICKS,
      })
    })
  )

  it.effect("reads the other files when the main one holds no figures", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      // A company's cover letter for a holder's report, then the report in
      // another layout, answered as if it held BBKP's figures.
      w.publish(changeOf("HMSP", { files: ["hmsp.pdf", "asha.pdf"] }))
      w.ai.replies.set("hmsp", recorded("hmsp"))
      w.ai.replies.set("asha", recorded("bbkp"))
      yield* w.archive()

      assert.deepInclude(yield* w.parse, {
        changesParsed: 1,
        costTicks: HMSP_TICKS + BBKP_TICKS,
      })
      assert.deepInclude(w.changes()[0], { path: pathOf("asha.pdf") })
      assert.deepStrictEqual(
        w.spend().map(({ path }) => path),
        [pathOf("hmsp.pdf"), pathOf("asha.pdf")]
      )
    })
  )

  it.effect(
    "reads a form by rules after a cover letter, where the stage binds no AI",
    () =>
      Effect.gen(function* () {
        const w = changesWorld({ ai: false })
        w.publish(changeOf("HMSP", { files: ["hmsp.pdf", "jsmr.pdf"] }))
        yield* w.archive()

        assert.deepInclude(yield* w.parse, {
          outcome: "complete",
          changesParsed: 1,
          changesWaiting: 0,
        })
        assert.deepInclude(w.changes()[0], { path: pathOf("jsmr.pdf") })
      })
  )

  it.effect(
    "reads a form by rules after a cover letter, while Workers AI refuses",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("HMSP", { files: ["hmsp.pdf", "jsmr.pdf"] }))
        w.ai.replies.set("hmsp", { error: "3040: Capacity exceeded" })
        yield* w.archive()

        assert.deepInclude(yield* w.parse, {
          outcome: "complete",
          changesParsed: 1,
          changesWaiting: 0,
        })
        assert.deepInclude(w.changes()[0], { path: pathOf("jsmr.pdf") })
        assert.deepStrictEqual(w.ai.requests, [])
      })
  )

  it.effect(
    "reads a form by rules after a cover letter, past the day's spend cap",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("HMSP", { files: ["hmsp.pdf", "jsmr.pdf"] }))
        w.publish(changeOf("ASHA", { stamp: "20261126101500" }))
        // 10,000 neurons, the cap, spent on ASHA, read first.
        w.ai.replies.set("asha", {
          ...recorded("bbkp"),
          usage: { neurons: 10_000 },
        })
        w.ai.replies.set("hmsp", recorded("hmsp"))
        yield* w.archive()

        assert.deepInclude(yield* w.parse, {
          outcome: "complete",
          changesParsed: 2,
          changesOverCap: 0,
        })
        assert.strictEqual(w.ai.requests.length, 1)
        assert.deepStrictEqual(
          w.changes().map(({ stock_code, path }) => [stock_code, path]),
          [
            ["ASHA", pathOf("asha.pdf")],
            ["HMSP", pathOf("jsmr.pdf")],
          ]
        )
      })
  )

  it.effect("fails one whose files hold no figures, naming a scan", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      // The cover letter, then the holder's report as a scan.
      w.publish(changeOf("HMSP", { files: ["hmsp.pdf", "hmsp-2.pdf"] }))
      w.publish(changeOf("ASHA"))
      w.ai.replies.set("hmsp", recorded("hmsp"))
      w.ai.replies.set("asha", recorded("asha"))
      yield* w.archive()

      const result = yield* w.parse

      assert.deepInclude(result, {
        outcome: "partial",
        changesParsed: 0,
        changesFailed: 2,
      })
      assert.deepStrictEqual(w.changes(), [])
      assert.deepStrictEqual(
        w
          .reads()
          .map(({ stock_code, outcome, message, cost_ticks }) => [
            stock_code,
            outcome,
            message,
            cost_ticks,
          ]),
        [
          ["ASHA", "failed", "No figures found in its files", ASHA_TICKS],
          [
            "HMSP",
            "failed",
            "No figures found, and no text to read in hmsp-2.pdf, as in a scan",
            HMSP_TICKS,
          ],
        ]
      )
    })
  )

  it.effect(
    "fails one whose file holds more text than our reader takes, saying why",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("HMSP", { files: ["hmsp.pdf", "hmsp-2.pdf"] }))
        w.ai.replies.set("hmsp", recorded("hmsp"))
        // Two pages, each of half the most runs and one more.
        const half = Array.from(
          { length: MAX_ATTACHMENT_RUNS / 2 + 1 },
          (_, at) => `BT 1 0 0 1 10 ${2 * at} Tm /F1 8 Tf (A) Tj ET\n`
        ).join("")
        w.idx.files.set(pathOf("hmsp-2.pdf"), { body: pdfOf([half, half]) })
        yield* w.archive()

        assert.deepInclude(yield* w.parse, { changesFailed: 1 })
        assert.deepInclude(w.reads()[0], {
          outcome: "failed",
          message: `No figures found, and hmsp-2.pdf can't be read: The PDF draws over ${MAX_ATTACHMENT_RUNS.toLocaleString("en-US")} runs of text`,
        })
      })
  )

  it.effect("fails a scan as unreadable, asking Workers AI nothing", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("BTPS", { files: ["btps-scan.pdf"] }))
      yield* w.archive()

      assert.deepInclude(yield* w.parse, {
        outcome: "partial",
        changesFailed: 1,
      })
      assert.deepInclude(w.reads()[0], {
        outcome: "failed",
        message:
          "No figures found, and no text to read in btps-scan.pdf, as in a scan",
        cost_ticks: 0,
      })
      assert.deepStrictEqual(w.ai.requests, [])
    })
  )

  it.effect("fails an answer that isn't the schema's, and stores no rows", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("JSMR"))
      w.publish(changeOf("ASHA"))
      w.ai.replies.set("asha", {
        text: '{"reports":[{"holder":"PT MESTIKA ARTA DIRGA"}]}',
        usage: { neurons: 50 },
      })
      yield* w.archive()

      const result = yield* w.parse

      assert.deepInclude(result, {
        outcome: "partial",
        changesParsed: 1,
        changesFailed: 1,
        changesWaiting: 0,
      })
      assert.deepStrictEqual(
        result.failures.map(({ stockCode, message }) => [stockCode, message]),
        [["ASHA", "Workers AI's answer for asha.pdf isn't the schema's"]]
      )
      assert.deepStrictEqual(
        w.changes().map(({ stock_code }) => stock_code),
        ["JSMR"]
      )
      assert.deepInclude(w.reads()[0], {
        stock_code: "ASHA",
        outcome: "failed",
        cost_ticks: 5_500_000,
      })
    })
  )

  it.effect(
    "fails an answer whose share figure isn't in its file's text, naming it, and asks no more",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        // Both of SPMA's disclosures Workers AI misread on Production.
        for (const day of ["21", "23"]) {
          w.publish(
            changeOf("SPMA", {
              stamp: `202611${day}101500`,
              number: `SPM/${day}`,
              files: [`spma-${day}.pdf`],
            })
          )
          w.ai.replies.set(`spma-${day}`, recorded(`spma-${day}`))
        }
        yield* w.archive()

        const result = yield* w.parse

        assert.deepInclude(result, {
          outcome: "partial",
          changesParsed: 0,
          changesFailed: 2,
          changesWaiting: 0,
          costTicks: 2 * SPMA_TICKS,
        })
        assert.deepStrictEqual(
          result.failures.map(({ message }) => message),
          [
            "Workers AI's answer for spma-23.pdf has 399,972,734,263 shares, which its text doesn't state",
            "Workers AI's answer for spma-21.pdf has 22,247,263 shares, which its text doesn't state",
          ]
        )
        assert.deepStrictEqual(w.changes(), [])
        assert.deepStrictEqual(
          w.reads().map(({ outcome, cost_ticks }) => [outcome, cost_ticks]),
          [
            ["failed", SPMA_TICKS],
            ["failed", SPMA_TICKS],
          ]
        )

        yield* w.parse

        assert.strictEqual(w.ai.requests.length, 2)
      })
  )

  it.effect(
    "keeps a right answer whose figures the reader split into runs",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("SPMA", { files: ["spma-21.pdf"] }))
        w.ai.replies.set("spma-21", {
          text: answered(4_022_247_263, 3_999_722_263, 22_525_000),
          usage: { neurons: 150 },
        })
        yield* w.archive()

        assert.deepInclude(yield* w.parse, {
          outcome: "complete",
          changesParsed: 1,
          changesNotAddingUp: 0,
        })
        assert.deepInclude(w.holders("SPMA")[0], {
          shares_before: 4_022_247_263,
          shares_after: 3_999_722_263,
        })
      })
  )

  it.effect(
    "tries the next file after an answer whose figures aren't in the first's text",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("SPMA", { files: ["asha.pdf", "spma-21.pdf"] }))
        w.ai.replies.set("asha", {
          text: answered(500, 400, 100),
          usage: { neurons: 100 },
        })
        w.ai.replies.set("spma-21", {
          text: answered(4_022_247_263, 3_999_722_263, 22_525_000),
          usage: { neurons: 150 },
        })
        yield* w.archive()

        assert.deepInclude(yield* w.parse, {
          outcome: "complete",
          changesParsed: 1,
          costTicks: 27_500_000,
        })
        assert.deepInclude(w.changes()[0], { path: pathOf("spma-21.pdf") })
      })
  )

  it.effect(
    "names the figure not in a file's text when no other file gives any",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(
          changeOf("SPMA", {
            files: ["spma-21.pdf", "hmsp.pdf", "spma-scan.pdf"],
          })
        )
        w.ai.replies.set("spma-21", recorded("spma-21"))
        w.ai.replies.set("hmsp", recorded("hmsp"))
        yield* w.archive()

        const { failures } = yield* w.parse

        assert.deepStrictEqual(
          failures.map(({ message }) => message),
          [
            "Workers AI's answer for spma-21.pdf has 22,247,263 shares, which its text doesn't state",
          ]
        )
      })
  )

  it.effect("counts a reply without its neurons by its tokens", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("ASHA"))
      // The probe's PKPK reply: 1,426 tokens in and 839 out, 102.58 neurons.
      w.ai.replies.set("asha", {
        text: '{"reports":[]}',
        usage: { prompt_tokens: 1426, completion_tokens: 839 },
      })
      yield* w.archive()

      yield* w.parse

      assert.deepStrictEqual(
        w.spend().map(({ cost_ticks }) => cost_ticks),
        [11_283_488]
      )
    })
  )

  it.effect("leaves one for the next run while Workers AI refuses", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("ASHA"))
      w.ai.replies.set("asha", { error: "3040: Capacity temporarily exceeded" })
      yield* w.archive()

      const result = yield* w.parse

      assert.deepInclude(result, {
        outcome: "partial",
        changesParsed: 0,
        changesFailed: 0,
        changesWaiting: 1,
        changesRefused: 1,
        refusalError: "Workers AI failed: 3040: Capacity temporarily exceeded",
      })
      assert.deepStrictEqual(
        result.failures.map(({ message }) => message),
        ["Workers AI failed: 3040: Capacity temporarily exceeded"]
      )
      assert.deepStrictEqual(w.reads(), [])

      w.ai.replies.set("asha", recorded("bbkp"))
      assert.deepInclude(yield* w.parse, {
        outcome: "complete",
        changesParsed: 1,
      })
    })
  )

  it.effect(
    "leaves one for the next run when Workers AI's answer refuses, and counts what it cost",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("ASHA"))
        // Codex's probe: a chat completion whose message refuses, its
        // content null.
        w.ai.replies.set("asha", {
          refusal: "I can't help with that.",
          usage: { neurons: 25 },
        })
        yield* w.archive()

        const result = yield* w.parse

        assert.deepInclude(result, {
          outcome: "partial",
          changesParsed: 0,
          changesFailed: 0,
          changesWaiting: 1,
          changesRefused: 1,
          refusalError: "Workers AI refused: I can't help with that.",
          costTicks: 2_750_000,
        })
        assert.deepStrictEqual(w.reads(), [])
        assert.deepStrictEqual(
          w.spend().map(({ cost_ticks }) => cost_ticks),
          [2_750_000]
        )

        w.ai.replies.set("asha", recorded("bbkp"))
        assert.deepInclude(yield* w.parse, {
          outcome: "complete",
          changesParsed: 1,
        })
      })
  )

  it.effect(
    "reads the forms by rules where the stage binds no AI, and leaves the rest waiting",
    () =>
      Effect.gen(function* () {
        const w = changesWorld({ ai: false })
        w.publish(changeOf("JSMR"))
        w.publish(changeOf("ASHA"))
        yield* w.archive()

        const result = yield* w.parse

        assert.deepInclude(result, {
          outcome: "partial",
          changesParsed: 1,
          changesWaiting: 1,
          // Not Workers AI refusing: the stage asks it nothing.
          changesRefused: 0,
          refusalError: null,
        })
        assert.deepStrictEqual(
          result.failures.map(({ stockCode, message }) => [stockCode, message]),
          [["ASHA", "Only Production reads with Workers AI"]]
        )
        assert.deepStrictEqual(w.ai.requests, [])
      })
  )

  it.effect(
    "leaves one waiting while HoldingsDb can't be reached, not as Workers AI refusing",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("ASHA"))
        w.ai.replies.set("asha", recorded("bbkp"))
        yield* w.archive()
        // Every attempt of the read step: the first and its five retries.
        w.storeDown(6)

        const result = yield* w.parse

        assert.deepInclude(result, {
          outcome: "partial",
          changesParsed: 0,
          changesWaiting: 1,
          changesRefused: 0,
          refusalError: null,
        })
        assert.deepStrictEqual(
          result.failures.map(({ stockCode, message }) => [stockCode, message]),
          [["ASHA", "HoldingsDb failed: D1_ERROR: unreachable"]]
        )
      })
  )

  it.effect(
    "counts every answer a run bought in its cost, a retried read's and a waiting one's",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("ASHA"))
        w.ai.replies.set("asha", recorded("bbkp"))
        yield* w.archive()
        // The first attempt's rows don't reach HoldingsDb: the step retries,
        // and buys a second answer.
        w.storeDown(1)

        assert.deepInclude(yield* w.parse, {
          changesParsed: 1,
          costTicks: 2 * BBKP_TICKS,
        })
        assert.strictEqual(w.ai.requests.length, 2)
        assert.deepInclude(w.reads()[0], { cost_ticks: 2 * BBKP_TICKS })

        const waiting = changesWorld()
        waiting.publish(changeOf("ASHA"))
        waiting.ai.replies.set("asha", recorded("bbkp"))
        yield* waiting.archive()
        // Every attempt of the read step: the first and its five retries.
        waiting.storeDown(6)

        assert.deepInclude(yield* waiting.parse, {
          changesWaiting: 1,
          costTicks: 6 * BBKP_TICKS,
        })
        assert.strictEqual(waiting.ai.requests.length, 6)
      })
  )
})

describe("the ownership-change parse run's plan and cap", () => {
  it.effect("reads one once, newest first, and none still on older rules", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("HMSP"))
      w.publish(changeOf("ASHA", { stamp: "20261125101500" }))
      yield* w.archive()
      const asked = () =>
        w.ai.requests.map(({ messages }) =>
          messages[0]?.content.endsWith(fixtureText("asha")) ? "ASHA" : "HMSP"
        )

      yield* w.parse
      assert.deepStrictEqual(asked(), ["ASHA", "HMSP"])
      w.ai.requests.length = 0
      assert.deepInclude(yield* w.parse, {
        outcome: "complete",
        changesParsed: 0,
        changesFailed: 0,
      })
      assert.deepStrictEqual(w.ai.requests, [])

      const later = changesWorld()
      later.publish(changeOf("JSMR"))
      yield* later.archive()
      later.olderRules()
      assert.deepInclude(yield* later.parse, { changesParsed: 0 })
      assert.deepStrictEqual(later.reads(), [])
    })
  )

  it.effect(
    "stops asking Workers AI at the day's spend cap, reads forms on, and asks on the next day",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("JSMR"))
        w.publish(changeOf("HMSP", { stamp: "20261125101500" }))
        w.publish(changeOf("ASHA", { stamp: "20261126101500" }))
        // 10,000 neurons, the cap: Workers AI's free daily allowance.
        w.ai.replies.set("asha", {
          ...recorded("bbkp"),
          usage: { neurons: 10_000 },
        })
        w.ai.replies.set("hmsp", recorded("bbkp"))
        yield* w.archive()

        // 1 December, 21:00 WIB.
        assert.deepInclude(yield* w.parse, {
          outcome: "partial",
          changesParsed: 2,
          changesWaiting: 0,
          changesOverCap: 1,
          failures: [],
          // $0.11, at $0.011 for 1,000 neurons.
          costTicks: 1_100_000_000,
        })
        assert.strictEqual(w.ai.requests.length, 1)
        assert.deepStrictEqual(
          w.changes().map(({ stock_code }) => stock_code),
          ["ASHA", "JSMR"]
        )

        // 23:59 WIB, the same day: HMSP, over the day's cap, is passed over.
        assert.deepInclude(yield* w.parseAt("2026-12-01T16:59:00Z"), {
          outcome: "complete",
          changesParsed: 0,
          changesOverCap: 0,
          more: false,
        })
        assert.strictEqual(w.ai.requests.length, 1)

        // 2 December, 00:01 WIB.
        assert.deepInclude(yield* w.parseAt("2026-12-01T17:01:00Z"), {
          outcome: "complete",
          changesParsed: 1,
          changesOverCap: 0,
        })
        assert.strictEqual(w.ai.requests.length, 2)
      })
  )

  it.effect("asks Workers AI on below the cap's 10,000 neurons", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("HMSP", { stamp: "20261125101500" }))
      w.publish(changeOf("ASHA", { stamp: "20261126101500" }))
      w.ai.replies.set("asha", {
        ...recorded("bbkp"),
        usage: { neurons: 9_999 },
      })
      w.ai.replies.set("hmsp", recorded("bbkp"))
      yield* w.archive()

      assert.deepInclude(yield* w.parse, {
        outcome: "complete",
        changesParsed: 2,
        changesOverCap: 0,
      })
      assert.strictEqual(w.ai.requests.length, 2)
    })
  )

  it.effect(
    "plans past the changes over the day's cap, so the day's next run reads the forms behind them, and leaves none more for it",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("JSMR"))
        w.publish(changeOf("ASHA", { stamp: "20261125101500" }))
        yield* w.archive()
        // 400 more changes Workers AI must read, newer than the form JSMR:
        // copies of ASHA, its file and all.
        const asha = "20261125101500-LK/ASHA"
        for (const n of Array.from(
          { length: MAX_CHANGES_PER_RUN },
          (_, index) => index
        ))
          for (const table of ["disclosure_version", "disclosure_attachment"]) {
            w.db.database.exec("DROP TABLE IF EXISTS temp.copied")
            w.db.database
              .prepare(
                `CREATE TEMP TABLE copied AS SELECT * FROM ${table} ` +
                  "WHERE disclosure_key = ?"
              )
              .run(asha)
            w.db.database
              .prepare("UPDATE temp.copied SET disclosure_key = ?")
              .run(`20261125101600-LK/A${String(n).padStart(4, "0")}`)
            w.db.database.exec(`INSERT INTO ${table} SELECT * FROM temp.copied`)
          }
        // 1 December's cap, 10,000 neurons, already spent.
        w.db.database
          .prepare(
            "INSERT INTO ai_spend (day, spent_at, disclosure_key, path, " +
              "parser_version, cost_ticks, run_id, refused) VALUES " +
              "('2026-12-01', '2026-12-01T03:00:00.000Z', ?, '/x.pdf', ?, " +
              "1100000000, 'admin-1', 0)"
          )
          .run(asha, VERSION)

        // 1 December, 21:00 WIB: the newest 400, all over the cap.
        assert.deepInclude(yield* w.parse, {
          changesParsed: 0,
          changesOverCap: MAX_CHANGES_PER_RUN,
          more: true,
        })
        // 22:00 WIB, the same day: past them, the last for Workers AI and
        // the form behind it, and none left this day's runs could read.
        assert.deepInclude(yield* w.parseAt("2026-12-01T15:00:00Z"), {
          changesParsed: 1,
          changesOverCap: 1,
          more: false,
        })
        assert.deepStrictEqual(
          w.changes().map(({ stock_code }) => stock_code),
          ["JSMR"]
        )
        // 23:00 WIB: nothing to plan.
        assert.deepInclude(yield* w.parseAt("2026-12-01T16:00:00Z"), {
          changesParsed: 0,
          changesOverCap: 0,
          more: false,
        })
        assert.deepStrictEqual(w.ai.requests, [])

        // 2 December, 00:30 WIB: the next day plans them again.
        assert.deepInclude(yield* w.parseAt("2026-12-01T17:30:00Z"), {
          changesOverCap: 0,
          more: true,
        })
        assert.strictEqual(w.ai.requests.length, MAX_CHANGES_PER_RUN)
      }),
    { timeout: 60_000 }
  )

  it.effect(
    "decides a retried read as its first attempt did, past its own spend",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("ASHA"))
        // 10,000 neurons, the cap, spent by this change alone.
        w.ai.replies.set("asha", {
          ...recorded("bbkp"),
          usage: { neurons: 10_000 },
        })
        yield* w.archive()
        // The first attempt's rows don't reach HoldingsDb: the step retries.
        w.storeDown(1)

        assert.deepInclude(yield* w.parse, {
          outcome: "complete",
          changesParsed: 1,
          changesOverCap: 0,
        })
        assert.strictEqual(w.ai.requests.length, 2)
        assert.deepStrictEqual(
          w.changes().map(({ stock_code }) => stock_code),
          ["ASHA"]
        )
      })
  )

  it.effect(
    "counts a change's spend in an earlier run against the cap, on its next run",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("ASHA"))
        // 10,000 neurons, the cap: Workers AI's free daily allowance.
        w.ai.replies.set("asha", {
          ...recorded("bbkp"),
          usage: { neurons: 10_000 },
        })
        yield* w.archive()
        // Every attempt of the read step: the first and its five retries.
        w.storeDown(6)
        assert.deepInclude(yield* w.parse, {
          outcome: "partial",
          changesWaiting: 1,
        })
        const asked = w.ai.requests.length

        // 23:59 WIB, the same day: its spend is past the cap.
        assert.deepInclude(yield* w.parseAt("2026-12-01T16:59:00Z"), {
          outcome: "partial",
          changesParsed: 0,
          changesWaiting: 0,
          changesOverCap: 1,
        })
        assert.strictEqual(w.ai.requests.length, asked)
      })
  )

  it.effect(
    "reads every change again under a new parser version, a run's bound at a time, new ones first",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("JSMR"))
        yield* w.archive()
        // Read before, by an older parser version, on 20 November.
        const older = Array.from(
          { length: MAX_CHANGES_PER_RUN + 1 },
          (_, n) => `20261120101500-LK/${String(n).padStart(4, "0")}`
        )
        for (const [n, key] of older.entries()) {
          w.db.database
            .prepare(
              "INSERT INTO disclosure_version (disclosure_key, language, " +
                "day, object_key, stored_at, run_id, stock_code, title, " +
                "fields, category, category_rules) VALUES (?, 'id', " +
                "'2026-11-20', 'x', '', 'r', 'BBCA', 't', 'read', " +
                "'ownership-change', ?)"
            )
            .run(key, CATEGORY_RULES)
          w.db.database
            .prepare(
              "INSERT INTO disclosure_attachment (disclosure_key, path, " +
                "day, object_key, stored_at, is_main) VALUES (?, '/a.pdf', " +
                "'2026-11-20', ?, '', 1)"
            )
            .run(key, `files/${n}`)
          w.holdings.database
            .prepare(
              "INSERT INTO ownership_change_read (disclosure_key, day, " +
                "stock_code, outcome, message, parser_version, cost_ticks, " +
                "read_at) VALUES (?, '2026-11-20', 'BBCA', 'parsed', NULL, " +
                "'rules/0+gpt-oss-120b/0', 0, '')"
            )
            .run(key)
        }
        const versions = () =>
          new Map(
            w.holdings.database
              .prepare(
                "SELECT disclosure_key AS key, parser_version AS version " +
                  "FROM ownership_change_read"
              )
              .all()
              .map((row) => {
                const { key, version } = row as Record<string, string>
                return [key, version]
              })
          )

        assert.deepInclude(yield* w.parse, {
          changesParsed: 1,
          changesFailed: MAX_CHANGES_PER_RUN - 1,
          more: true,
        })
        const first = versions()
        assert.strictEqual(first.get("20261124101500-LK/JSMR"), VERSION)
        // The oldest two wait for the next run, on the older version.
        assert.deepStrictEqual(older.map((key) => first.get(key)).slice(0, 3), [
          "rules/0+gpt-oss-120b/0",
          "rules/0+gpt-oss-120b/0",
          VERSION,
        ])

        assert.deepInclude(yield* w.parse, {
          changesParsed: 0,
          changesFailed: 2,
          more: false,
        })
        assert.isTrue(
          [...versions().values()].every((version) => version === VERSION)
        )
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "waits for every attachment to be stored or unavailable before reading one",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        // The cover letter is stored; the form itself is still downloading.
        w.publish(changeOf("HMSP", { files: ["hmsp.pdf", "jsmr.pdf"] }))
        w.ai.replies.set("hmsp", recorded("hmsp"))
        w.idx.files.set(pathOf("jsmr.pdf"), { body: "", status: 503 })
        yield* w.archive()

        assert.deepInclude(yield* w.parse, {
          changesParsed: 0,
          changesFailed: 0,
        })
        assert.deepStrictEqual(w.reads(), [])
        assert.deepStrictEqual(w.ai.requests, [])

        w.file("jsmr.pdf", fixtureText("jsmr"))
        yield* w.archive()

        assert.deepInclude(yield* w.parse, {
          changesParsed: 1,
          changesFailed: 0,
        })
        assert.deepInclude(w.changes()[0], { path: pathOf("jsmr.pdf") })

        // A form IDX never serves is read without, once it is unavailable.
        const gone = changesWorld()
        gone.publish(changeOf("HMSP", { files: ["hmsp.pdf", "jsmr.pdf"] }))
        gone.ai.replies.set("hmsp", recorded("hmsp"))
        gone.idx.files.set(pathOf("jsmr.pdf"), { body: "", status: 404 })
        yield* gone.archive()
        gone.db.database
          .prepare(
            "UPDATE disclosure_attachment SET unavailable_at = ? " +
              "WHERE stored_at IS NULL"
          )
          .run("2026-12-01T00:00:00.000Z")

        assert.deepInclude(yield* gone.parse, { changesFailed: 1 })
        assert.deepInclude(gone.reads()[0], {
          outcome: "failed",
          message: "No figures found in its files",
        })
      })
  )

  it.effect("reads no disclosure of another category", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(
        changeOf("BBCA", { title: "Laporan Bulanan Registrasi Pemegang Efek" })
      )
      yield* w.archive()

      assert.deepInclude(yield* w.parse, { changesParsed: 0, changesFailed: 0 })
      assert.deepStrictEqual(w.ai.requests, [])
    })
  )
})

describe("an ownership change IDX lists again", () => {
  // 10:15 and 10:30 WIB on 26 November 2026, after the world's first run.
  const AGAIN = new Date("2026-11-26T03:15:00Z")
  const RECATEGORIZED = new Date("2026-11-26T03:30:00Z")

  // Lists JSMR's change again in both languages with its file at `file`,
  // a PDF of `text`, stores that revision, and decides its category again,
  // which a parse run waits for.
  const revise = Effect.fnUntraced(function* (
    w: ReturnType<typeof changesWorld>,
    file: string,
    text: string
  ) {
    const again = changeOf("JSMR", { files: [file] })
    for (const language of ["id", "en"] as const)
      w.idx.versions[language].splice(0, 1, replyOf(again, language))
    w.file(file, text)
    const revised = yield* w.archive(AGAIN)
    yield* w.archive(RECATEGORIZED)
    return revised
  })

  it.effect("is read again from its current revision's other file", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("JSMR"))
      yield* w.archive()
      assert.deepInclude(yield* w.parse, { changesParsed: 1 })
      yield* revise(w, "jsmr_r.pdf", fixtureText("tris"))

      assert.deepInclude(yield* w.parse, { changesParsed: 1 })

      assert.deepInclude(w.changes()[0], { path: pathOf("jsmr_r.pdf") })
      assert.deepInclude(yield* w.parse, { changesParsed: 0 })
    })
  )

  it.effect(
    "loses its earlier rows when Workers AI's answer for its new file has a figure that isn't in it",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("JSMR"))
        yield* w.archive()
        yield* w.parse
        yield* revise(w, "jsmr_r.pdf", fixtureText("spma-21"))
        w.ai.replies.set("spma-21", recorded("spma-21"))

        assert.deepInclude(yield* w.parse, { changesFailed: 1 })

        assert.deepStrictEqual(w.changes(), [])
        assert.deepStrictEqual(w.stored(), {
          ownership_change: 0,
          ownership_change_holder: 0,
          ownership_change_transaction: 0,
        })
        assert.deepInclude(w.reads()[0], { outcome: "failed" })
      })
  )

  it.effect("is not read again when its new path holds the same bytes", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("JSMR"))
      yield* w.archive()
      yield* w.parse
      const revised = yield* revise(w, "jsmr_r.pdf", fixtureText("jsmr"))
      assert.strictEqual(revised.revisionsAdded, 2)

      assert.deepInclude(yield* w.parse, {
        changesParsed: 0,
        changesFailed: 0,
      })
      assert.deepInclude(w.changes()[0], { path: pathOf("jsmr.pdf") })
    })
  )

  it.effect(
    "read before reads named their file is read again once its revision's main file is stored, and one never revised is not",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("JSMR"))
        yield* w.archive()
        yield* w.parse
        w.holdings.database.exec(
          "UPDATE ownership_change_read SET file_sha256 = NULL"
        )
        assert.deepInclude(yield* w.parse, { changesParsed: 0 })
        yield* revise(w, "jsmr_r.pdf", fixtureText("tris"))

        assert.deepInclude(yield* w.parse, { changesParsed: 1 })

        assert.deepInclude(w.changes()[0], { path: pathOf("jsmr_r.pdf") })
        assert.deepInclude(yield* w.parse, { changesParsed: 0 })
      })
  )
})
