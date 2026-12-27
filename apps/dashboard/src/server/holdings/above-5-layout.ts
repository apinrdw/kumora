// The layout of IDX's "holders above 5%" list, the same in its xlsx reports
// (above-5.ts) and in the PDFs it published before them (above-5-pdf.ts): the
// title, the two header rows, the columns and the legend.
import { Effect } from "effect"

export const TITLE =
  "KEPEMILIKAN EFEK DIATAS 5% BERDASARKAN SID (PUBLIK) per tanggal"

export const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const

// The columns, 0-based from A.
export const NO = 0
export const CODE = 1
export const ISSUER = 2
export const CUSTODIAN = 3
export const HOLDER = 4
export const ACCOUNT = 5
export const NATIONALITY = 8
export const DOMICILE = 9
export const STATUS = 10
export const PREVIOUS = { shares: 11, combined: 12, percentage: 13 } as const
export const CURRENT = { shares: 14, combined: 15, percentage: 16 } as const
export const CHANGE = 17

// The investor-level columns, filled on a block's first row only.
export const INVESTOR_COLUMNS: ReadonlyArray<number> = [
  NO,
  ISSUER,
  HOLDER,
  PREVIOUS.combined,
  PREVIOUS.percentage,
  CURRENT.combined,
  CURRENT.percentage,
]

export const SHARES_LABEL = "Jumlah Saham"
export const COMBINED_LABEL = "Saham Gabungan Per Investor"
export const PERCENTAGE_LABEL = "Persentase Kepemilikan Per Investor (%)"

// A side's three labels, under its `Kepemilikan Per`.
const SIDE_LABELS = [SHARES_LABEL, COMBINED_LABEL, PERCENTAGE_LABEL]

export const HELD_ON = "Kepemilikan Per"

// 2026-11-20 as the title writes it, `20 Nov 2026`, and as the header does,
// `20-NOV-2026`.
export const titleDate = (date: string) =>
  Effect.sync(
    () =>
      `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`
  )
const headerDate = (date: string) =>
  Effect.sync(
    () =>
      `${date.slice(8, 10)}-${(MONTHS[Number(date.slice(5, 7)) - 1] ?? "").toUpperCase()}-${date.slice(0, 4)}`
  )

// The two header rows of the list of `date`, from A.
export const headerRows = Effect.fnUntraced(function* (
  previousDay: string,
  date: string
) {
  return {
    header: [
      "No",
      "Kode Efek",
      "Nama Emiten",
      "Nama Pemegang Rekening Efek",
      "Nama Pemegang Saham",
      "Nama Rekening Efek",
      "Alamat",
      "Alamat (Lanjutan)",
      "Kebangsaan",
      "Domisili",
      "Status (Lokal/Asing)",
      `${HELD_ON} ${yield* headerDate(previousDay)}`,
      "",
      "",
      `${HELD_ON} ${yield* headerDate(date)}`,
      "",
      "",
      "Perubahan",
    ],
    subheader: [
      ...Array.from({ length: PREVIOUS.shares }, () => ""),
      ...SIDE_LABELS,
      ...SIDE_LABELS,
    ],
  }
})

// The rows after the data, in order, each a text in A alone.
export const LEGEND: ReadonlyArray<string> = [
  "Keterangan",
  "* Font:",
  "Hitam = tidak ada perubahan kepemilikan",
  "Biru = Ada perubahan persentase kepemilikan tetapi masih tetap diatas 5% dibandingkan hari sebelumnya",
]
