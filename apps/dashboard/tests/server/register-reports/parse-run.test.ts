import { assert, describe, it } from "@effect/vitest"
import { WibDate } from "@workspace/relay"
import { Effect } from "effect"

import {
  type RegisterReport,
  registerReports,
  REPORTS_A_PAGE,
} from "@/server/disclosures/disclosure-index"
import { CATEGORY_RULES } from "@/server/disclosures/disclosure-category"
import { MAX_PDF_BYTES } from "@/server/holdings/pdf"
import {
  MAX_REPORTS_PER_RUN,
  REPORTS_PER_STEP,
} from "@/server/register-reports/parse-run"

import { plain } from "../../plain.ts"
import {
  keyOf,
  pathOf,
  type Published,
  replyOf,
} from "../disclosures/fake-idx.ts"
import { movedAsRead } from "../disclosures/moved-copy.ts"
import { editPdf } from "../holdings/pdf-of.ts"
import { ADDRESS, fixture, reportOf, reportsWorld, TITLE } from "./world.ts"

// [number, name, direct, route, percentage, thousandths, one person]
type Row = readonly [
  number,
  string,
  boolean,
  string | null,
  string,
  number | null,
  boolean,
]

const shown = (rows: ReadonlyArray<Record<string, unknown>>) =>
  rows.map((row): Row => [
    Number(row["number"]),
    String(row["name"]),
    row["direct"] === 1,
    row["route"] as string | null,
    String(row["percentage"]),
    row["percentage_thousandths"] as number | null,
    row["one_person"] === 1,
  ])

const VISION = "PT MNC Vision Networks Tbk"
const REPORTS: ReadonlyArray<{
  readonly name: string
  readonly rows: ReadonlyArray<Row>
}> = [
  {
    name: "bbca-2026-04",
    rows: [
      [
        1,
        "Robert Budi Hartono",
        false,
        "PT Dwimuria Investama Andalan",
        "54,942 %",
        54_942,
        true,
      ],
      [
        2,
        "Bambang Hartono",
        false,
        "PT Dwimuria Investama Andalan",
        "54,942 %",
        54_942,
        true,
      ],
      [3, "Robert Budi Hartono", true, null, "0,023 %", 23, true],
      [4, "Bambang Hartono", true, null, "0,022 %", 22, true],
    ],
  },
  {
    name: "byan-2026-10",
    rows: [
      [1, "Dato' DR. Low Tuck Kwong", true, null, "30,31 %", 30_310, true],
    ],
  },
  {
    name: "ammn-2026-10",
    rows: [[1, "AGOES PROJOSASMITO", true, null, "289.179.940 %", null, true]],
  },
  {
    name: "nrca-2026-10",
    rows: [
      [
        1,
        "Masyarakat (Pemegang Saham dari PT Surya Semesta Internusa Tbk)",
        false,
        null,
        "%",
        null,
        false,
      ],
    ],
  },
  {
    name: "bisi-2026-10",
    rows: [[1, "Keluarga Jiaravanon", false, "0", "0 %", 0, false]],
  },
  {
    name: "asii-2026-10",
    rows: [
      [
        1,
        "Mohon merujuk pada 'Informasi Lain' bagian Pemilik Manfaat Perseroan",
        false,
        "0",
        "0 %",
        0,
        false,
      ],
    ],
  },
  {
    name: "tlkm-2026-10",
    rows: [
      [
        1,
        "Negara Republik Indonesia melalui BP BUMN",
        true,
        null,
        "0,521 %",
        521,
        false,
      ],
    ],
  },
  {
    name: "msky-2026-10",
    rows: [
      [
        1,
        "Bapak Ferry Aryanto - Direktur PT MNC Vision Networks Tbk selaku pemegang saham dari Perseroan",
        false,
        VISION,
        "91,9 %",
        91_900,
        false,
      ],
      [
        2,
        "Ibu Vera Tanamihardja - Direktur PT MNC Vision Networks Tbk selaku pemegang saham dari Perseroan",
        false,
        VISION,
        "91,9 %",
        91_900,
        false,
      ],
    ],
  },
  // The form IDX has generated since late November 2026.
  {
    name: "kpig-2026-10-browser",
    rows: [
      [
        1,
        "Henry Suparman - Direktur PT MNC Asia Holding Tbk selaku Pemegang Saham dari Perseroan",
        false,
        "PT MNC Asia Holding Tbk",
        "11,99",
        11_990,
        false,
      ],
    ],
  },
  // Its heading is on the page before its table.
  {
    name: "ptpp-2026-10-browser",
    rows: [
      [
        1,
        "NEGARA REPUBLIK INDONESIA DIWAKILI OLEH BP BUMN",
        true,
        null,
        "0,51",
        510,
        false,
      ],
    ],
  },
  // Four decimals.
  {
    name: "bata-2026-09-browser",
    rows: [[1, "BAFIN", true, null, "82,0144", 82_014, true]],
  },
  {
    name: "simp-2026-10-browser",
    rows: [
      [
        1,
        "Indofood Agri Resources Limited*)",
        true,
        null,
        "73,46",
        73_460,
        false,
      ],
    ],
  },
]

describe("the register-report parse run", () => {
  it.effect("stores each report under its disclosure", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      w.publish(reportOf("BBCA"), fixture("bbca-2026-04"))
      w.publish(
        reportOf("KPIG", { stamp: "20261124235959" }),
        fixture("kpig-2026-10-browser")
      )
      yield* w.archive()

      const result = yield* w.parse

      assert.deepInclude(result, {
        outcome: "complete",
        reportsParsed: 2,
        reportsPassedOver: 0,
        reportsFailed: 0,
        failures: [],
        more: false,
        error: null,
      })
      assert.deepStrictEqual(w.reports(), [
        {
          stock_code: "BBCA",
          period: "2026-04",
          day: "2026-11-10",
          published_at: "2026-11-10T03:15:00.000Z",
          path: pathOf("bbca.pdf"),
          parser_version: 1,
        },
        {
          stock_code: "KPIG",
          period: "2026-10",
          day: "2026-11-24",
          published_at: "2026-11-24T16:59:59.000Z",
          path: pathOf("kpig.pdf"),
          parser_version: 1,
        },
      ])
      assert.deepStrictEqual(
        w.owners("BBCA").map(({ holder_key }) => holder_key),
        [
          "BUDI HARTONO ROBERT",
          "BAMBANG HARTONO",
          "BUDI HARTONO ROBERT",
          "BAMBANG HARTONO",
        ]
      )
    })
  )

  it.effect("reads each report's table as printed", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      for (const { name } of REPORTS)
        w.publish(reportOf(name.slice(0, 4).toUpperCase()), fixture(name))
      yield* w.archive()

      yield* w.parse

      for (const { name, rows } of REPORTS)
        assert.deepStrictEqual(
          shown(w.owners(name.slice(0, 4).toUpperCase())),
          rows,
          name
        )
    })
  )

  it.effect("reads a table over pages, in either form", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      w.publish(reportOf("AADI"), fixture("aadi-2026-10"))
      w.publish(reportOf("LONG"), fixture("long-browser"))
      yield* w.archive()

      yield* w.parse

      const aadi = shown(w.owners("AADI"))
      assert.strictEqual(aadi.length, 49)
      assert.strictEqual(new Set(aadi.map(([, name]) => name)).size, 12)
      assert.deepStrictEqual(aadi[11], [
        12,
        "Garibaldi Thohir",
        false,
        "PT Alamtri Resources",
        "15,372 %",
        15_372,
        true,
      ])
      assert.deepStrictEqual(aadi[42], [
        43,
        "Edwin Soeryadjaya",
        true,
        null,
        "3,518 %",
        3_518,
        true,
      ])
      const long = shown(w.owners("LONG"))
      assert.deepStrictEqual(
        long.map(([number, name]) => [number, name]),
        Array.from({ length: 40 }, (_, n) => [n + 1, `Budi Contoh ${n + 1}`])
      )
    })
  )

  it.effect("parses an empty table as a report with no rows", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      w.publish(reportOf("BTEL"), fixture("btel-2026-10"))
      yield* w.archive()

      const result = yield* w.parse

      assert.deepInclude(result, { outcome: "complete", reportsParsed: 1 })
      assert.deepInclude(w.reports()[0], {
        stock_code: "BTEL",
        period: "2026-10",
      })
      assert.deepStrictEqual(w.owners("BTEL"), [])
    })
  )

  it.effect("keeps a month's report beside its correction", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      w.publish(reportOf("BYAN"), fixture("byan-2026-10"))
      w.publish(
        reportOf("BYAN", {
          stamp: "20261112091500",
          number: "E009/BYAN-K",
          files: ["byan-k.pdf"],
          title: `${TITLE} (KOREKSI)`,
        }),
        yield* editPdf(fixture("byan-2026-10"), (content) =>
          content.replace("30,31 %", "8,3 %")
        )
      )
      yield* w.archive()

      yield* w.parse

      assert.deepStrictEqual(
        w.reports().map(({ period, day }) => [period, day]),
        [
          ["2026-10", "2026-11-10"],
          ["2026-10", "2026-11-12"],
        ]
      )
      assert.deepStrictEqual(
        w.owners("BYAN").map(({ percentage }) => percentage),
        ["30,31 %", "8,3 %"]
      )
    })
  )

  it.effect("reads a report once, and again under a new parser version", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      w.publish(reportOf("BYAN"), fixture("byan-2026-10"))
      w.publish(reportOf("BBCA"), fixture("bbca-2026-03"))
      yield* w.archive()
      yield* w.parse

      w.bucket.gets.length = 0
      assert.deepInclude(yield* w.parse, {
        outcome: "complete",
        reportsParsed: 0,
        reportsPassedOver: 0,
      })
      assert.deepStrictEqual(w.bucket.gets, [])

      w.bumpParser()
      assert.deepInclude(yield* w.parse, {
        reportsParsed: 1,
        reportsPassedOver: 1,
      })
      assert.deepInclude(w.reports()[0], { parser_version: 1 })
      assert.strictEqual(w.owners("BYAN").length, 1)
    })
  )

  it.effect("passes over a period before April 2026", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      w.publish(reportOf("BBCA"), fixture("bbca-2026-03"))
      // It has the table, but history starts at the April period.
      w.publish(
        reportOf("BBCA", { number: "E009/K", files: ["k.pdf"] }),
        fixture("bbca-2026-03-correction")
      )
      yield* w.archive()

      const result = yield* w.parse

      assert.deepInclude(result, {
        outcome: "complete",
        reportsParsed: 0,
        reportsPassedOver: 2,
      })
      assert.deepStrictEqual(w.reports(), [])
      assert.deepStrictEqual(
        w.reads().map(({ outcome, period }) => [outcome, period]),
        [
          ["early", "2026-03"],
          ["early", "2026-03"],
        ]
      )
    })
  )

  it.effect("parses a report filed under another title by its heading", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      // AADI's real entry of 12 October 2026, over a real report's file.
      w.publish(
        reportOf("AADI", {
          title:
            "Laporan Bulanan Registrasi Pemilik Efek periode September 2026",
        }),
        fixture("aadi-2026-10")
      )
      w.publish(
        reportOf("BYAN", { title: "Perubahan Struktur Pemegang Saham" }),
        fixture("byan-2026-10")
      )
      // The real one's own file: a letter about the report.
      w.publish(
        reportOf("ADRO", {
          title:
            "Laporan Bulanan Registrasi Pemilik Efek periode September 2026",
        }),
        fixture("aadi-letter")
      )
      // The same IDX form, headed as a change of the shareholder structure.
      w.publish(
        reportOf("BIPI", { title: "Perubahan Struktur Pemegang Saham" }),
        fixture("bipi-structure")
      )
      // Not a PDF at all, so nothing says it is a report.
      w.publish(
        reportOf("TMPO", { title: "Perubahan Struktur Pemegang Saham" }),
        "<!DOCTYPE html>"
      )
      // Any other title isn't read.
      w.publish(
        reportOf("ASII", { title: "Transaksi Afiliasi" }),
        fixture("asii-2026-10")
      )
      yield* w.archive()

      const result = yield* w.parse

      assert.deepInclude(result, {
        outcome: "complete",
        reportsParsed: 2,
        reportsPassedOver: 3,
        reportsFailed: 0,
      })
      assert.deepStrictEqual(
        w.reports().map(({ stock_code }) => stock_code),
        ["AADI", "BYAN"]
      )
      w.bucket.gets.length = 0
      yield* w.parse
      assert.deepStrictEqual(w.bucket.gets, [])
    })
  )

  it.effect(
    "reads one that names it LBRE by its heading, which keeps its listed category",
    () =>
      Effect.gen(function* () {
        const w = reportsWorld()
        const report = reportOf("BYAN", {
          title: "Penyampaian lbre Oktober 2026",
        })
        w.publish(report, fixture("byan-2026-10"))
        yield* w.archive()

        assert.deepInclude(yield* w.parse, {
          outcome: "complete",
          reportsParsed: 1,
        })
        assert.deepStrictEqual(w.category(keyOf(report)), "uncategorized")
      })
  )

  it.effect(
    "reads no disclosure still categorized under older rules, until a disclosure run decides it again",
    () =>
      Effect.gen(function* () {
        const w = reportsWorld()
        w.publish(reportOf("BBCA"), fixture("bbca-2026-04"))
        w.publish(
          reportOf("BYAN", { title: "Perubahan Struktur Pemegang Saham" }),
          fixture("byan-2026-10")
        )
        yield* w.archive()
        w.olderRules()

        assert.deepInclude(yield* w.parse, {
          outcome: "complete",
          reportsParsed: 0,
          reportsPassedOver: 0,
        })

        yield* w.archive()
        assert.deepInclude(yield* w.parse, { reportsParsed: 2 })
      })
  )

  it.effect("stores no address of any report", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      const names = [...REPORTS.map(({ name }) => name), "aadi-2026-10"]
      for (const name of names) {
        const stock = name.slice(0, 4).toUpperCase()
        w.publish(reportOf(stock), fixture(name))
        // The same table with a label the reader doesn't know.
        w.publish(
          reportOf(stock, {
            number: `E009/${stock}/2`,
            files: [`${stock}-2.pdf`],
          }),
          yield* editPdf(fixture(name), (content) =>
            content.replaceAll("(Alamat)", "(Domisili)")
          )
        )
      }
      yield* w.archive()

      const result = yield* w.parse

      assert.isAbove(result.reportsParsed, 10)
      assert.isAbove(result.reportsFailed, 5)
      assert.notInclude(w.everythingStored(), ADDRESS)
      assert.notInclude(JSON.stringify(result), ADDRESS)
    })
  )
})

// A report the run can't parse, and why.
const BROKEN: ReadonlyArray<{
  readonly what: string
  readonly edit: (content: string) => string
  readonly message: string
}> = [
  {
    what: "a label the reader doesn't know",
    edit: (content) => content.replace("(Alamat)", "(Domisili)"),
    message:
      "Column 3 of the ultimate-beneficial-owner table isn't labelled Alamat",
  },
  {
    what: "columns in another order",
    edit: (content) =>
      content
        .replace("(Alamat)", "(Nama Pemilik Manfaat )")
        .replace("(Nama Pemilik Manfaat)", "(Alamat)"),
    message:
      "Column 2 of the ultimate-beneficial-owner table isn't labelled Nama Pemilik Manfaat",
  },
  {
    what: "a header the reader doesn't know",
    edit: (content) => content.replace("(Nama Pemilik Manfaat)", "(Nama)"),
    message:
      "The ultimate-beneficial-owner table's header isn't one the reader knows",
  },
  {
    what: "a row numbered out of turn",
    edit: (content) => content.replace(/\(2\)Tj/, "(3)Tj"),
    message: "Row 2 of the ultimate-beneficial-owner table isn't numbered 2",
  },
  {
    what: "a direct flag that is neither",
    edit: (content) => content.replace("(Ya)", "(Mungkin)"),
    message:
      "Row 3 of the ultimate-beneficial-owner table says neither Ya nor Tidak",
  },
  {
    what: "a table that isn't followed by what follows it",
    edit: (content) => content.replace("* Persentase Kepemilikan", "Catatan"),
    message:
      "Text the reader doesn't know follows the ultimate-beneficial-owner table",
  },
  {
    what: "no table",
    edit: (content) =>
      content.replace("pengendali tingkat individu", "pengendali akhir"),
    message: "The register report has no ultimate-beneficial-owner table",
  },
  {
    what: "a period no month names",
    edit: (content) => content.replace("bulan April -", "bulan Aprill -"),
    message: "The register report's period isn't a month",
  },
  {
    what: "a period after its publish day",
    edit: (content) => content.replace("bulan April -", "bulan Desember -"),
    message:
      "The register report names a period after its publish day: 2026-12",
  },
  {
    what: "a heading that isn't the report's",
    edit: (content) =>
      content.replaceAll(/Pemegang Efek {2}yang berakhir/g, "Efek"),
    message: "The file isn't headed as a register report",
  },
]

// BYAN's only name, 24 characters in 9 points.
const NAME = "(Dato' DR. Low Tuck Kwong)Tj"

const OVERPRINTED =
  "Text of the ultimate-beneficial-owner table is set over other text"
const ACROSS = "Text runs over a border of the ultimate-beneficial-owner table"
const SPACED =
  "Text of the ultimate-beneficial-owner table is spaced in a way the reader doesn't know"

// Text in the name's cell whose place the reader can't be sure of.
const MISPLACED: ReadonlyArray<{
  readonly what: string
  readonly edit: (content: string) => string
  readonly message: string
}> = [
  {
    what: "an address over the name",
    edit: (content) =>
      content.replace(NAME, `${NAME} 60 0 Td (JALAN RAHASIA)Tj`),
    message: OVERPRINTED,
  },
  {
    what: "an address over the name, placed apart",
    edit: (content) =>
      content.replace(NAME, `${NAME} 1 0 0 1 300 277.66 Tm (JALAN RAHASIA)Tj`),
    message: OVERPRINTED,
  },
  {
    what: "a name run on over its border by a move",
    edit: (content) =>
      content.replace(
        NAME,
        `${NAME} 180 0 Td (Contoh Contoh)Tj 100 0 Td (JALAN RAHASIA)Tj`
      ),
    message: ACROSS,
  },
  {
    what: "a name run on over its border in one string",
    edit: (content) =>
      content.replace(NAME, `(Budi${" ".repeat(120)}JALAN RAHASIA)Tj`),
    message: ACROSS,
  },
  {
    what: "gaps that add up inside an array",
    edit: (content) =>
      content.replace(
        NAME,
        `[(Dato' DR. Low Tuck Kwong) ${"-900 ".repeat(28)}(JALAN RAHASIA)]TJ`
      ),
    message: SPACED,
  },
  ...["200 Tw", "40 Tc", "400 Tz"].map((spacing) => ({
    what: `spacing (${spacing})`,
    edit: (content: string) =>
      content.replace(NAME, `${spacing} (Budi JALAN RAHASIA)Tj`),
    message: SPACED,
  })),
  {
    what: "spacing kept from before a saved state",
    edit: (content) =>
      content.replace(NAME, `200 Tw q 0 Tw Q (Budi JALAN RAHASIA)Tj`),
    message: SPACED,
  },
]

describe("a report stored before pointers", () => {
  it.effect(
    "is read whole when the migration moves it as the run reads it",
    () =>
      Effect.gen(function* () {
        const w = reportsWorld()
        w.publish(reportOf("BBCA"), fixture("bbca-2026-04"))
        yield* w.archive()
        movedAsRead(w.bucket, w.db, "bbca.pdf")

        yield* w.parse

        assert.deepStrictEqual(
          w.reads().map(({ outcome }) => outcome),
          ["parsed"]
        )
      })
  )
})

describe("a report the run can't parse", () => {
  for (const { what, edit, message } of BROKEN)
    it.effect(`fails alone: ${what}`, () =>
      Effect.gen(function* () {
        const w = reportsWorld()
        w.publish(reportOf("BYAN"), fixture("byan-2026-10"))
        const broken = reportOf("BBCA")
        const edited = yield* editPdf(fixture("bbca-2026-04"), edit)
        w.publish(broken, edited)
        yield* w.archive()

        const result = yield* w.parse

        assert.deepInclude(result, {
          outcome: "partial",
          reportsParsed: 1,
          reportsFailed: 1,
        })
        assert.deepStrictEqual(plain(result.failures), [
          {
            disclosure: keyOf(broken),
            stockCode: "BBCA",
            message,
          },
        ])
        assert.deepStrictEqual(
          w.reports().map(({ stock_code }) => stock_code),
          ["BYAN"]
        )
        assert.deepInclude(w.reads()[0], {
          stock_code: "BBCA",
          outcome: "failed",
          message,
        })
      })
    )

  it.effect("cuts an address set on the name's line", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      // As far on as the address column, 1.17 ems for each of its letters.
      w.publish(
        reportOf("BYAN"),
        yield* editPdf(fixture("byan-2026-10"), (content) =>
          content.replace(NAME, `${NAME} 252 0 Td (JALAN RAHASIA)Tj`)
        )
      )
      yield* w.archive()

      assert.deepInclude(yield* w.parse, { reportsParsed: 1 })

      assert.deepStrictEqual(
        w.owners("BYAN").map(({ name }) => name),
        ["Dato' DR. Low Tuck Kwong"]
      )
      assert.notInclude(w.everythingStored(), "RAHASIA")
    })
  )

  for (const { what, edit, message } of MISPLACED)
    it.effect(`fails alone, quoting nothing: ${what}`, () =>
      Effect.gen(function* () {
        const w = reportsWorld()
        w.publish(
          reportOf("BYAN"),
          yield* editPdf(fixture("byan-2026-10"), edit)
        )
        yield* w.archive()

        const result = yield* w.parse

        assert.deepStrictEqual(
          result.failures.map((failure) => failure.message),
          [message]
        )
        assert.notInclude(w.everythingStored(), "RAHASIA")
      })
    )

  it.effect("keeps its earlier rows", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      w.publish(reportOf("BBCA"), fixture("bbca-2026-04"))
      yield* w.archive()
      yield* w.parse
      const held = w.owners("BBCA")
      w.bumpParser()
      const file = w.fileKey("bbca.pdf")
      const object = w.bucket.objects.get(file)
      assert.isDefined(object)
      w.bucket.objects.set(file, {
        ...object,
        bytes: yield* editPdf(fixture("bbca-2026-04"), (content) =>
          content.replace("(Alamat)", "(Domisili)")
        ),
      })

      const result = yield* w.parse

      assert.deepInclude(result, { outcome: "partial", reportsFailed: 1 })
      assert.deepStrictEqual(w.owners("BBCA"), held)
      assert.deepInclude(w.reads()[0], {
        outcome: "failed",
        period: "2026-04",
      })
      // Its main file is the same, so the next run doesn't read it again.
      assert.deepInclude(yield* w.parse, {
        outcome: "complete",
        reportsFailed: 0,
      })
    })
  )

  it.effect("is one under another title only when it was parsed before", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      const title = "Perubahan Struktur Pemegang Saham"
      w.publish(reportOf("BBCA", { title }), fixture("bbca-2026-04"))
      w.publish(reportOf("BYAN", { title }), "<!DOCTYPE html>")
      yield* w.archive()
      assert.deepInclude(yield* w.parse, {
        reportsParsed: 1,
        reportsPassedOver: 1,
        reportsFailed: 0,
      })
      const held = w.owners("BBCA")
      const reads = {
        stock_code: "BBCA",
        outcome: "failed",
        period: null,
        message: "The disclosure archive has no such file",
      }
      w.bucket.objects.delete(w.fileKey("bbca.pdf"))

      // And again: a failure that kept the rows still does.
      for (const _ of [1, 2]) {
        w.bumpParser()
        const result = yield* w.parse

        assert.deepInclude(result, {
          outcome: "partial",
          reportsPassedOver: 1,
          reportsFailed: 1,
        })
        assert.deepStrictEqual(
          result.failures.map(({ stockCode, message }) => [stockCode, message]),
          [["BBCA", "The disclosure archive has no such file"]]
        )
        assert.deepStrictEqual(w.owners("BBCA"), held)
        assert.deepInclude(
          w.reads().map((row) => ({ ...row })),
          reads
        )
      }
    })
  )

  it.effect("is one too large, not a PDF, or of no stock", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      const large = reportOf("BIGG")
      w.publish(large, "x".repeat(MAX_PDF_BYTES + 1))
      w.publish(reportOf("HTML"), "<!DOCTYPE html>")
      w.publish(
        reportOf("NONE", { stock: "", number: "E009/NONE" }),
        fixture("byan-2026-10")
      )
      yield* w.archive()
      w.bucket.gets.length = 0

      const result = yield* w.parse

      assert.deepStrictEqual(
        result.failures.map(({ stockCode, message }) => [stockCode, message]),
        [
          ["BIGG", "The PDF is over 2,097,152 bytes"],
          ["HTML", "The file isn't a PDF"],
          [null, "IDX names no stock for the register report"],
        ]
      )
      assert.isFalse(w.bucket.gets.some((key) => key.endsWith("bigg.pdf")))
    })
  )

  it.effect("waits for the next run when a store is down", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      w.publish(reportOf("BBCA"), fixture("bbca-2026-04"))
      yield* w.archive()
      w.holdings.failBatch = (sql) =>
        sql.some((each) => each.includes("register_report_owner"))

      const result = yield* w.parse

      assert.deepInclude(result, { outcome: "partial", reportsFailed: 1 })
      assert.deepStrictEqual(w.reads(), [])
      w.holdings.failBatch = undefined
      assert.deepInclude(yield* w.parse, {
        outcome: "complete",
        reportsParsed: 1,
      })
    })
  )

  it.effect("fails the run when its candidates can't be listed", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      w.publish(reportOf("BYAN"), fixture("byan-2026-10"))
      yield* w.archive()
      w.holdings.failBatch = () => true

      const failure = yield* Effect.flip(w.parse)

      assert.strictEqual(failure.step, "plan:2026-11")
      const row = w.db.database
        .prepare("SELECT outcome FROM run WHERE run_kind = ?")
        .get("parse-register-report")
      assert.deepStrictEqual({ ...row }, { outcome: "failed" })
    })
  )
})

// `count` register reports of 24 November with keys of the longest length,
// in the index alone: their files aren't in the bucket.
const seedCandidates = (w: ReturnType<typeof reportsWorld>, count: number) => {
  const version = w.db.database.prepare(
    "INSERT INTO disclosure_version (disclosure_key, language, day, " +
      "object_key, stored_at, run_id, stock_code, title, fields, category, " +
      "category_rules) VALUES (?, 'id', '2026-11-24', 'x', '', 'r', 'BBCA', " +
      "?, 'read', 'register-report', ?)"
  )
  const attachment = w.db.database.prepare(
    "INSERT INTO disclosure_attachment (disclosure_key, path, day, " +
      "object_key, stored_at, is_main) VALUES (?, '/a.pdf', '2026-11-24', ?, '', 1)"
  )
  for (let n = 0; n < count; n++) {
    const key = `20261124101500-${String(n).padStart(5, "0")}`.padEnd(200, "x")
    version.run(key, TITLE, CATEGORY_RULES)
    attachment.run(key, `files/${n}`)
  }
}

describe("a run's limits", () => {
  it.effect("lists a month a step, back to the first month with fields", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      w.publish(reportOf("BBCA"), fixture("bbca-2026-04"))
      yield* w.archive()

      yield* w.parse

      assert.deepStrictEqual(w.stepNames, [
        "plan",
        "plan:2026-12",
        "plan:2026-11",
        "plan:2026-10",
        "plan:2026-09",
        "plan:2026-08",
        "plan:2026-07",
        "plan:2026-06",
        "plan:2026-05",
        "plan:2026-04",
        "parse:1",
        "summary",
      ])
    })
  )

  it.effect("lists no month beyond a full run", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      seedCandidates(w, MAX_REPORTS_PER_RUN + 1)

      yield* w.parse

      assert.deepStrictEqual(
        w.stepNames.filter((name) => name.startsWith("plan")),
        ["plan", "plan:2026-12", "plan:2026-11"]
      )
    })
  )

  it.effect("lists a month's reports a page at a time", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      seedCandidates(w, REPORTS_A_PAGE + 1)
      const day = WibDate.make("2026-11-24")
      const list = (...after: ReadonlyArray<RegisterReport>) =>
        registerReports(day, day, after[0]).pipe(Effect.provide(w.db.layer))

      const first = yield* list()
      assert.lengthOf(first, REPORTS_A_PAGE)
      assert.lengthOf(yield* list(...first.slice(-1)), 1)
    })
  )

  it.effect(
    "reads at most MAX_REPORTS_PER_RUN, the newest, and the next run the rest",
    () =>
      Effect.gen(function* () {
        const w = reportsWorld()
        seedCandidates(w, MAX_REPORTS_PER_RUN + REPORTS_PER_STEP + 1)

        const first = yield* w.parse
        assert.deepInclude(first, {
          outcome: "partial",
          reportsFailed: MAX_REPORTS_PER_RUN,
          more: true,
        })
        assert.strictEqual(first.failures.length, 100)
        assert.deepInclude(plain(first.failures)[0], {
          stockCode: "BBCA",
          message: "The disclosure archive has no such file",
        })

        const second = yield* w.parse
        assert.deepInclude(second, {
          reportsFailed: REPORTS_PER_STEP + 1,
          more: false,
        })
      }),
    { timeout: 30_000 }
  )
})

describe("a register report's file", () => {
  const pointerKey = (w: ReturnType<typeof reportsWorld>, name: string) => {
    const key = [...w.bucket.objects.keys()].find((each) =>
      each.endsWith(`/${name}`)
    )
    assert.isDefined(key)
    return key
  }

  // The world's one attachment indexed at its own key, as the attachment
  // migration run leaves one it was cut off from between rewriting its
  // object and indexing it, or as a whole copy stored before pointers is.
  const indexedAt = (w: ReturnType<typeof reportsWorld>, key: string) =>
    w.db.database
      .prepare("UPDATE disclosure_attachment SET object_key = ?")
      .run(key)

  it.effect(
    "is read through the pointer its index names, as the same bytes",
    () =>
      Effect.gen(function* () {
        const w = reportsWorld()
        w.publish(reportOf("BYAN"), fixture("byan-2026-10"))
        yield* w.archive()
        const pointer = pointerKey(w, "byan.pdf")
        indexedAt(w, pointer)
        assert.strictEqual(w.bucket.objects.get(pointer)?.body, "")

        assert.deepInclude(yield* w.parse, {
          outcome: "complete",
          reportsParsed: 1,
        })
        assert.strictEqual(w.owners("BYAN").length, 1)
      })
  )

  it.effect("is read as a whole copy stored before pointers", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      w.publish(reportOf("BYAN"), fixture("byan-2026-10"))
      yield* w.archive()
      const copy = pointerKey(w, "byan.pdf")
      indexedAt(w, copy)
      const file = w.fileKey("byan.pdf")
      const blob = w.bucket.objects.get(file)
      assert.isDefined(blob)
      w.bucket.objects.set(copy, { ...blob, customMetadata: {} })
      w.bucket.objects.delete(file)

      assert.deepInclude(yield* w.parse, {
        outcome: "complete",
        reportsParsed: 1,
      })
      // Its read names the file as its candidate does, from its object
      // key: none for a whole copy, so the next run finds it read.
      assert.deepStrictEqual(
        w.holdings.database
          .prepare("SELECT file_sha256 FROM register_report_read")
          .all(),
        [{ file_sha256: null }]
      )
      assert.deepInclude(yield* w.parse, { reportsParsed: 0 })
    })
  )
})

describe("a register report IDX lists again", () => {
  // 10:00 WIB on 12 November 2026, then an hour later: the report's day,
  // 10 November, is a recent day of both runs.
  const FIRST = new Date("2026-11-12T03:00:00Z")
  const AGAIN = new Date("2026-11-12T04:00:00Z")

  // Lists `published` again in both languages with its main attachment
  // at `file`, holding `body`.
  const relist = (
    w: ReturnType<typeof reportsWorld>,
    published: Published,
    file: string,
    body: Uint8Array<ArrayBuffer> | string
  ) => {
    const again = { ...published, files: [file] }
    for (const language of ["id", "en"] as const)
      w.idx.versions[language].splice(
        w.idx.versions[language].findIndex(({ pengumuman }) =>
          pengumuman.Id2?.startsWith(keyOf(published))
        ),
        1,
        replyOf(again, language)
      )
    w.idx.files.set(pathOf(file), { body })
  }

  // A disclosure run that stores the revision, then one whose categories
  // step decides its category again, which a parse run waits for.
  const revise = Effect.fnUntraced(function* (
    w: ReturnType<typeof reportsWorld>
  ) {
    const revised = yield* w.archive(AGAIN)
    yield* w.archive(new Date(AGAIN.getTime() + 15 * 60_000))
    return revised
  })

  const parsedOnce = Effect.fnUntraced(function* (
    w: ReturnType<typeof reportsWorld>
  ) {
    yield* w.archive(FIRST)
    assert.deepInclude(yield* w.parse, { reportsParsed: 1 })
  })

  it.effect(
    "is read again when its current revision's main file is another",
    () =>
      Effect.gen(function* () {
        const w = reportsWorld()
        const report = reportOf("BBCA")
        w.publish(report, fixture("bbca-2026-04"))
        yield* parsedOnce(w)
        relist(w, report, "bbca_r.pdf", fixture("byan-2026-10"))
        yield* revise(w)

        assert.deepInclude(yield* w.parse, { reportsParsed: 1 })

        assert.deepInclude(w.reports()[0], {
          path: pathOf("bbca_r.pdf"),
        })
        assert.deepStrictEqual(
          w.owners("BBCA").map(({ name }) => name),
          ["Dato' DR. Low Tuck Kwong"]
        )
        assert.deepInclude(yield* w.parse, { reportsParsed: 0 })
      })
  )

  it.effect("is not read again when its new path holds the same bytes", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      const report = reportOf("BBCA")
      w.publish(report, fixture("bbca-2026-04"))
      yield* parsedOnce(w)
      relist(w, report, "bbca_r.pdf", fixture("bbca-2026-04"))
      assert.strictEqual((yield* revise(w)).revisionsAdded, 2)
      w.bucket.gets.length = 0

      assert.deepInclude(yield* w.parse, {
        reportsParsed: 0,
        reportsFailed: 0,
      })
      assert.deepStrictEqual(w.bucket.gets, [])
    })
  )

  it.effect("waits until its new main file is stored", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      const report = reportOf("BBCA")
      w.publish(report, fixture("bbca-2026-04"))
      yield* parsedOnce(w)
      relist(w, report, "bbca_r.pdf", "")
      w.idx.files.set(pathOf("bbca_r.pdf"), { body: "", status: 503 })
      yield* revise(w)

      assert.deepInclude(yield* w.parse, { reportsParsed: 0 })

      w.idx.files.set(pathOf("bbca_r.pdf"), { body: fixture("byan-2026-10") })
      yield* w.archive(new Date("2026-11-12T05:00:00Z"))
      assert.deepInclude(yield* w.parse, { reportsParsed: 1 })
      assert.deepInclude(w.reports()[0], { path: pathOf("bbca_r.pdf") })
    })
  )

  it.effect("keeps its earlier rows when the new file can't be read", () =>
    Effect.gen(function* () {
      const w = reportsWorld()
      const report = reportOf("BBCA")
      w.publish(report, fixture("bbca-2026-04"))
      yield* parsedOnce(w)
      const held = w.owners("BBCA")
      relist(w, report, "bbca_r.pdf", "%PDF-1.4 not a report")
      yield* revise(w)

      assert.deepInclude(yield* w.parse, { reportsFailed: 1 })

      assert.deepStrictEqual(w.owners("BBCA"), held)
      assert.deepInclude(w.reads()[0], { outcome: "failed" })
      assert.deepInclude(yield* w.parse, { reportsFailed: 0 })
    })
  )

  // A read recorded before reads named their file.
  const readUnnamed = (w: ReturnType<typeof reportsWorld>) =>
    w.holdings.database.exec(
      "UPDATE register_report_read SET file_sha256 = NULL"
    )

  it.effect(
    "read before reads named their file is read again once, from its revision's stored main file",
    () =>
      Effect.gen(function* () {
        const w = reportsWorld()
        const report = reportOf("BBCA")
        w.publish(report, fixture("bbca-2026-04"))
        yield* parsedOnce(w)
        readUnnamed(w)
        relist(w, report, "bbca_r.pdf", fixture("byan-2026-10"))
        yield* revise(w)

        assert.deepInclude(yield* w.parse, { reportsParsed: 1 })

        assert.deepInclude(w.reports()[0], { path: pathOf("bbca_r.pdf") })
        assert.deepInclude(yield* w.parse, { reportsParsed: 0 })
      })
  )

  it.effect(
    "read before reads named their file, and never revised, is not read again",
    () =>
      Effect.gen(function* () {
        const w = reportsWorld()
        w.publish(reportOf("BBCA"), fixture("bbca-2026-04"))
        yield* parsedOnce(w)
        readUnnamed(w)
        w.bucket.gets.length = 0

        assert.deepInclude(yield* w.parse, { reportsParsed: 0 })
        assert.deepStrictEqual(w.bucket.gets, [])
      })
  )
})
