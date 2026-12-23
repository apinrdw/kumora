// The two machine-made ownership-change forms, read by plain rules from our
// PDF reader's lines (./attachment-text.ts): KSEI's AKSes form, which a holder
// files from December 2025 on, and IDX's e-reporting form, which a company
// filed until then. Each is in Indonesian, then again in English, which is
// skipped. Any other layout is none of theirs, and goes to Workers AI.
// A field is read from its line's text; a table's cell from the runs under
// its column's header, by their x, never by their order in a line: a row
// whose runs can't all be placed, or whose cells don't read, makes the form
// none of theirs, so no row is stored half-read.
// The rule reader that drafted the probe's answers shows the layouts and
// their wrinkles (docs/research/xai-ownership-changes/forms.py.txt).
// A change to what these rules answer raises RULES_VERSION (./version.ts).
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
import { Effect, Option } from "effect"

import type { TextRun } from "../holdings/pdf-content.ts"
import type { Report } from "./answer.ts"
import type { AttachmentText, TextLine } from "./attachment-text.ts"

type Transaction = Report["transactions"][number]

const MONTHS: Readonly<Record<string, number>> = {
  januari: 1,
  februari: 2,
  maret: 3,
  april: 4,
  mei: 5,
  juni: 6,
  juli: 7,
  agustus: 8,
  september: 9,
  oktober: 10,
  november: 11,
  desember: 12,
}

// AKSes writes a month as its first three letters, in Indonesian.
const SHORT_MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  mei: 5,
  jun: 6,
  jul: 7,
  agu: 8,
  agt: 8,
  sep: 9,
  okt: 10,
  nov: 11,
  des: 12,
}

const KINDS: Readonly<Record<string, Transaction["kind"]>> = {
  pembelian: "buy",
  penjualan: "sell",
}

// A kind as both forms write it: one capitalised word.
const KIND = /^[A-Z][a-z]+$/

// Pembelian and Penjualan; any other, such as Lainnya or Pengalihan, is
// other.
const kindOf = Effect.fnUntraced(function* (kind: string) {
  return KINDS[kind.toLowerCase()] ?? "other"
})

// An Indonesian number, as 1.000.000 or 4.173,325 or 0,00222%%; null for
// none or a dash.
const numberOf = Effect.fnUntraced(function* (text: string | undefined) {
  const plain = (text ?? "")
    .replace(/%+$/, "")
    .replace(/ Unit$/, "")
    .trim()
  if (!/^\d[\d.]*(,\d+)?$/.test(plain)) return null
  return Number(plain.replaceAll(".", "").replace(",", "."))
})

const isoDate = Effect.fnUntraced(function* (
  year: number,
  month: number | undefined,
  day: number
) {
  return month === undefined
    ? null
    : `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
})

// "31 Oktober 2023", as IDX's form writes a date.
const longDate = Effect.fnUntraced(function* (text: string | undefined) {
  const [, day, month, year] =
    /^(\d{1,2}) ([A-Za-z]+) (\d{4})$/.exec(text?.trim() ?? "") ?? []
  if (day === undefined || month === undefined || year === undefined)
    return null
  return yield* isoDate(Number(year), MONTHS[month.toLowerCase()], Number(day))
})

// "02-Des-2025", as AKSes writes a date.
const shortDate = Effect.fnUntraced(function* (text: string) {
  const [, day, month, year] =
    /^(\d\d)-([A-Z][a-z]{2})-(20\d\d)$/.exec(text) ?? []
  if (day === undefined || month === undefined || year === undefined)
    return null
  return yield* isoDate(
    Number(year),
    SHORT_MONTHS[month.toLowerCase()],
    Number(day)
  )
})

const OWNERSHIP: Readonly<Record<string, Transaction["ownership"]>> = {
  langsung: "direct",
  "tidak langsung": "indirect",
}

const ownershipOf = Effect.fnUntraced(function* (text: string | undefined) {
  return OWNERSHIP[(text ?? "").trim().toLowerCase()] ?? null
})

// The Indonesian half of `lines`: those before the first that holds
// `english`.
const indonesian = Effect.fnUntraced(function* (
  lines: ReadonlyArray<TextLine>,
  english: string
) {
  const at = lines.findIndex(({ text }) => text.includes(english))
  return at === -1 ? lines : lines.slice(0, at)
})

// A line that opens a field: its label and the value on its line.
type Labelled = Option.Option<readonly [label: string, value: string]>

// A form's fields, by label: a line that opens with a label starts a field,
// and each line after it that opens with none continues its value, as a
// wrapped name or purpose does, page breaks aside. `last` is the form's last
// field, whose line closes them: what follows it is a table's or the
// letter's. None when `last` isn't there, as then no field's end can be told.
const fieldsOf = Effect.fnUntraced(function* (
  lines: ReadonlyArray<TextLine>,
  labelled: (line: string) => Effect.Effect<Labelled>,
  last: string
) {
  const fields = new Map<string, string>()
  let open: string | undefined
  for (const { text } of lines) {
    const opened = yield* labelled(text)
    if (Option.isSome(opened)) {
      const [label, value] = opened.value
      if (label === last) return Option.some(fields.set(label, value))
      open = label
      fields.set(label, value)
    } else if (open !== undefined)
      fields.set(open, `${fields.get(open) ?? ""} ${text}`.trim())
  }
  return Option.none()
})

// A field's value, null for none or a dash.
const valueOf = Effect.fnUntraced(function* (value: string | undefined) {
  return value === undefined || value === "" || value === "-" ? null : value
})

// A run's text, trimmed.
const textOf = Effect.fnUntraced(function* (run: TextRun) {
  return run.text.trim()
})

const DIRECTORS = new Set(["direksi", "komisaris", "dewan komisaris"])

type TableTransaction = Omit<Transaction, "ownership" | "purpose">

// The e-reporting form's table's headers, as IDX's system writes them; the
// last wraps "ditransaksikan" onto a line of its own. A table split over
// pages repeats them on each.
const EREPORT_HEADERS = [
  "Jenis Transaksi",
  "Harga Transaksi",
  "Tanggal Transaksi",
  "Jumlah Saham yang",
]
const EREPORT_HEADER_WRAP = "ditransaksikan"

// Where the e-reporting table's columns sit when `line` is its header: the
// middle of each header, as its cells sit centred under it.
const ereportColumns = Effect.fnUntraced(function* (line: TextLine) {
  const texts = yield* Effect.forEach(line.runs, textOf)
  return texts.join("\n") === EREPORT_HEADERS.join("\n")
    ? Option.some(line.runs.map(({ x, reach }) => (x + reach) / 2))
    : Option.none()
})

// A line of the e-reporting table, each run taken by the column whose
// middle is nearest its own: its kind, price, date and shares. None when a
// cell doesn't read; a price may be blank.
const ereportRow = Effect.fnUntraced(function* (
  line: TextLine,
  middles: ReadonlyArray<number>
) {
  const cells: Array<Array<string>> = middles.map(() => [])
  for (const run of line.runs) {
    const middle = (run.x + run.reach) / 2
    const distances = middles.map((at) => Math.abs(at - middle))
    cells[distances.indexOf(Math.min(...distances))]?.push(yield* textOf(run))
  }
  const [kind = "", price = "", date = "", shares = ""] = cells.map((cell) =>
    cell.join(" ")
  )
  const count = yield* numberOf(shares)
  const day = yield* longDate(date)
  const priced = yield* numberOf(price)
  if (!KIND.test(kind) || count === null || day === null) return Option.none()
  if (priced === null && price !== "") return Option.none()
  return Option.some({
    kind: yield* kindOf(kind),
    shares: count,
    price_rp: priced,
    date: day,
  } satisfies TableTransaction)
})

// A holder's transactions in the e-reporting form's table: every line from
// its header to the next field a row. Some empty when the block has no
// table; none when a row doesn't read.
const tableTransactions = Effect.fnUntraced(function* (
  lines: ReadonlyArray<TextLine>
) {
  const transactions: Array<TableTransaction> = []
  let middles: ReadonlyArray<number> | undefined
  let headerWraps = false
  for (const line of lines) {
    const header = yield* ereportColumns(line)
    if (Option.isSome(header)) {
      middles = header.value
      headerWraps = true
      continue
    }
    if (middles === undefined) continue
    if (headerWraps && line.text === EREPORT_HEADER_WRAP) {
      headerWraps = false
      continue
    }
    headerWraps = false
    if (Option.isSome(yield* ereportLabelled(line.text))) break
    const row = yield* ereportRow(line, middles)
    if (Option.isNone(row)) return Option.none()
    transactions.push(row.value)
  }
  return Option.some(transactions)
})

// The third template's transactions: a field each.
const fieldTransactions = Effect.fnUntraced(function* (
  fields: ReadonlyMap<string, string>
) {
  const kind = fields.get("Jenis Transaksi")
  const shares = yield* numberOf(fields.get("Jumlah Saham yang ditransaksikan"))
  if (kind === undefined || shares === null) return []
  return [
    {
      kind: yield* kindOf(kind),
      shares,
      price_rp: yield* numberOf(fields.get("Harga Transaksi")),
      date: yield* longDate(fields.get("Tanggal Transaksi")),
    } satisfies TableTransaction,
  ]
})

const HOLDER = "Nama Pemegang Saham"

// The e-reporting form's last field.
const EREPORT_LAST = "Status Kepemilikan Saham"

// The e-reporting form's labels, as IDX's system writes them, "Pengedali"
// too. Only these open a field: its table's cells are two spaces apart, as a
// label and its value are.
const EREPORT_LABELS = [
  "Kategori",
  "Status Pengedali",
  "Nama Saham Perusahaan Terbuka",
  "Kewarganegaraan",
  HOLDER,
  "Jumlah Saham Sebelum Transaksi",
  "Persentase Saham Sebelum Transaksi",
  "Persentase Saham yang ditransaksikan",
  "Jenis Transaksi",
  "Harga Transaksi",
  "Tanggal Transaksi",
  "Jumlah Saham yang ditransaksikan",
  "Tujuan Transaksi",
  "Jumlah Saham Setelah Transaksi",
  "Persentase Saham Sesudah Transaksi",
  EREPORT_LAST,
]

// IDX's e-reporting form writes `label  value`, or, in a third template,
// `label: value`; a label with no value stands alone.
const ereportLabelled = Effect.fnUntraced(function* (
  line: string
): Effect.fn.Return<Labelled> {
  for (const label of EREPORT_LABELS) {
    if (!line.startsWith(label)) continue
    const value = /^(?:(?: {2}|: ?)(.*))?$/.exec(line.slice(label.length))
    if (value !== null) return Option.some([label, (value[1] ?? "").trim()])
  }
  return Option.none()
})

// One holder's block of IDX's e-reporting form; none when its fields can't
// be told apart, or a row of its table doesn't read.
const ereportHolder = Effect.fnUntraced(function* (
  block: ReadonlyArray<TextLine>
) {
  const found = yield* fieldsOf(block, ereportLabelled, EREPORT_LAST)
  const table = yield* tableTransactions(block)
  if (Option.isNone(found) || Option.isNone(table)) return Option.none()
  const fields = found.value
  const number = (label: string) => numberOf(fields.get(label))
  const ownership = yield* ownershipOf(fields.get(EREPORT_LAST))
  const purpose = yield* valueOf(fields.get("Tujuan Transaksi"))
  const transactions =
    table.value.length > 0 ? table.value : yield* fieldTransactions(fields)
  return Option.some({
    holder: fields.get(HOLDER) ?? "",
    stock_code: null,
    is_director_or_commissioner: DIRECTORS.has(
      (fields.get("Kategori") ?? "").toLowerCase()
    ),
    shares_before: yield* number("Jumlah Saham Sebelum Transaksi"),
    shares_after: yield* number("Jumlah Saham Setelah Transaksi"),
    voting_pct_before: yield* number("Persentase Saham Sebelum Transaksi"),
    voting_pct_after: yield* number("Persentase Saham Sesudah Transaksi"),
    transactions: transactions.map((transaction) => ({
      ...transaction,
      ownership,
      purpose,
    })),
  } satisfies Report)
})

// IDX's e-reporting form: a block of fields a holder, each opening at its
// Kategori; none when a block can't be read.
const ereport = Effect.fnUntraced(function* (lines: ReadonlyArray<TextLine>) {
  const own = yield* indonesian(lines, "Go To Indonesian Page")
  const starts = own.flatMap(({ text }, at) =>
    /^Kategori(?: {2}|:)/.test(text) ? [at] : []
  )
  return Option.all(
    yield* Effect.forEach(starts, (start, index) =>
      ereportHolder(own.slice(start, starts[index + 1]))
    )
  )
})

// AKSes's `label  : value`, the value maybe empty.
const aksesLabelled = Effect.fnUntraced(function* (
  line: string
): Effect.fn.Return<Labelled> {
  const [, label, value = ""] = /^(\S.*?) {2}:(?: (.*))?$/.exec(line) ?? []
  return label === undefined
    ? Option.none()
    : Option.some([label, value.trim()])
})

// The AKSes form's last field, before its table.
const AKSES_LAST = "Hak Suara Setelah Transaksi"

// The AKSes table's columns, by their headers' words, left to right.
const AKSES_COLUMNS = [
  ["kind", "Jenis Transaksi"],
  ["repo", "Repurchase Agreement"],
  ["status", "Status Kepemilikan"],
  ["owner", "Nama Pemilik Langsung"],
  ["unexercised", "Jumlah EBE yang belum dilaksanakan (Unit)"],
  ["deadline", "Batas Akhir Periode Pelaksanaan"],
  ["shares", "Jumlah Saham (Unit)"],
  ["classification", "Klasifikasi Saham"],
  ["price", "Harga (Rp)"],
  ["date", "Tanggal Transaksi"],
  ["purpose", "Tujuan Transaksi"],
] as const

type AksesColumn = (typeof AKSES_COLUMNS)[number][0]

// A count or price in AKSes's table, as 4.615,00.
const AMOUNT = /^\d[\d.]*,\d\d$/

// The field after the AKSes table, whose line ends it.
const AKSES_TABLE_END = "Keterangan Pengendali"

// Lines further apart than this are in different bands: the header, a row,
// or the field after the table. A band's lines are 5.2 to 10.5 apart, bands
// 27.6 or more, over 62 AKSes forms of December 2025 (measured).
const ROW_GAP = 20

// How far a run may sit left of its column's header, which it sits right of
// by 6.7 in every form measured.
const PLACE_SLACK = 1

// The lines of `lines` in bands, each on one page.
const bandsOf = Effect.fnUntraced(function* (lines: ReadonlyArray<TextLine>) {
  const bands: Array<Array<TextLine>> = []
  for (const line of lines) {
    const band = bands.at(-1)
    const last = band?.at(-1)
    if (
      band !== undefined &&
      last !== undefined &&
      last.page === line.page &&
      last.y - line.y <= ROW_GAP
    )
      band.push(line)
    else bands.push([line])
  }
  return bands
})

// A band's runs, top down, then from the left.
const runsOf = Effect.fnUntraced(function* (band: ReadonlyArray<TextLine>) {
  return band.flatMap(({ runs }) => runs)
})

// Where the AKSes table's columns start, from its header `band`: the left of
// each column's words. None when the headers aren't the form's.
const aksesColumns = Effect.fnUntraced(function* (
  band: ReadonlyArray<TextLine>
) {
  const columns: Array<{ left: number; words: Array<string> }> = []
  const runs = [...(yield* runsOf(band))].sort((a, b) => a.x - b.x)
  for (const run of runs) {
    const column = columns.at(-1)
    if (column !== undefined && run.x - column.left <= PLACE_SLACK)
      column.words.push(yield* textOf(run))
    else columns.push({ left: run.x, words: [yield* textOf(run)] })
  }
  const headers = columns.map(({ words }) => words.join(" ")).join("\n")
  return headers === AKSES_COLUMNS.map(([, header]) => header).join("\n")
    ? Option.some(columns.map(({ left }) => left))
    : Option.none()
})

// Each column's runs in a row `band`, by the columns that start at `lefts`:
// a run belongs to the last that starts left of it, and reaches no further
// than the next one's start. None when a run can't be placed.
const aksesCells = Effect.fnUntraced(function* (
  band: ReadonlyArray<TextLine>,
  lefts: ReadonlyArray<number>
) {
  const cells: Array<Array<string>> = lefts.map(() => [])
  for (const run of yield* runsOf(band)) {
    const column =
      lefts.filter((left) => left - PLACE_SLACK <= run.x).length - 1
    const next = lefts[column + 1]
    const cell = cells[column]
    if (cell === undefined || (next !== undefined && run.reach > next))
      return Option.none()
    cell.push(yield* textOf(run))
  }
  return Option.some(cells)
})

// A row's cells, by column.
type AksesCells = ReadonlyArray<ReadonlyArray<string>>

// A kind as AKSes writes it, maybe wrapped: Pembelian, or Pelaksanaan
// (exercise) Efek Bersifat Ekuitas.
const AKSES_KIND = /^[A-Z][A-Za-z() ]*$/

// A row of AKSes's table, each cell by its own rule. A date is whole, or in
// pieces over lines, as 16-Des- and 2025. None when its kind, repo, status,
// shares, price or date doesn't read; a price may be a dash.
const aksesRow = Effect.fnUntraced(function* (cells: AksesCells) {
  const cell = (column: AksesColumn, between = " ") =>
    (cells[AKSES_COLUMNS.findIndex(([name]) => name === column)] ?? []).join(
      between
    )
  const kind = cell("kind")
  const repo = cell("repo")
  const ownership = yield* ownershipOf(cell("status"))
  const shares = cell("shares")
  const price = cell("price")
  const date = yield* shortDate(cell("date", ""))
  if (
    !AKSES_KIND.test(kind) ||
    (repo !== "Ya" && repo !== "Tidak") ||
    ownership === null ||
    !AMOUNT.test(shares) ||
    (price !== "-" && !AMOUNT.test(price)) ||
    date === null
  )
    return Option.none()
  return Option.some({
    kind: yield* kindOf(kind),
    ownership,
    shares: yield* numberOf(shares),
    price_rp: yield* numberOf(price),
    date,
    purpose: yield* valueOf(cell("purpose")),
  } satisfies Transaction)
})

// Whether `band` is the AKSes table's header: it holds the words "Jenis
// Transaksi", in one run or two.
const isAksesHeader = Effect.fnUntraced(function* (
  band: ReadonlyArray<TextLine>
) {
  return (yield* runsOf(band)).some(({ text }) =>
    /^Jenis(?: Transaksi)?$/.test(text.trim())
  )
})

// A page of AKSes's table: where its columns start, and whether its header
// opens a page after the first, where a row cut by the page goes on.
interface AksesPage {
  readonly page: number
  readonly lefts: ReadonlyArray<number>
  readonly opensPage: boolean
}

// Places the row `band` under `table`'s columns in `rows`: a row of its own,
// or, opening a page with no kind, the rest of the row the page cut. None
// when a run can't be placed.
const placeAksesRow = Effect.fnUntraced(function* (
  rows: Array<Array<Array<string>>>,
  band: ReadonlyArray<TextLine>,
  table: AksesPage
) {
  const cells =
    band[0]?.page === table.page
      ? yield* aksesCells(band, table.lefts)
      : Option.none()
  if (Option.isNone(cells)) return Option.none()
  const cut = rows.at(-1)
  if (table.opensPage && cut !== undefined && cells.value[0]?.length === 0)
    cells.value.forEach((cell, at) => cut[at]?.push(...cell))
  else rows.push(cells.value)
  return Option.some(rows)
})

// The page of AKSes's table that the header `band` opens, with `read` rows
// before it. None when its headers aren't the form's.
const aksesPage = Effect.fnUntraced(function* (
  band: ReadonlyArray<TextLine>,
  read: number
) {
  return Option.map(yield* aksesColumns(band), (lefts): AksesPage => ({
    page: band[0]?.page ?? 0,
    lefts,
    opensPage: read > 0,
  }))
})

// The rows of AKSes's table, from its header to the field after it, each
// page of it under its own header. None when a header isn't the form's, a
// run can't be placed, a row doesn't read, or the table has no end.
const aksesTransactions = Effect.fnUntraced(function* (
  lines: ReadonlyArray<TextLine>
) {
  const rows: Array<Array<Array<string>>> = []
  let table: AksesPage | undefined
  for (const band of yield* bandsOf(lines)) {
    if (band[0]?.text.startsWith(AKSES_TABLE_END) === true)
      return table === undefined
        ? Option.none()
        : Option.all(yield* Effect.forEach(rows, aksesRow))
    if (yield* isAksesHeader(band)) {
      const opened = yield* aksesPage(band, rows.length)
      if (Option.isNone(opened)) return Option.none()
      table = opened.value
    } else if (table !== undefined) {
      if (Option.isNone(yield* placeAksesRow(rows, band, table)))
        return Option.none()
      table = { ...table, opensPage: false }
    }
  }
  return Option.none()
})

const AKSES_HOLDER = "Nama (sesuai SID)"

// KSEI's AKSes form: one holder, its fields, then its table; none when its
// fields can't be told apart or its table can't be read.
const akses = Effect.fnUntraced(function* (lines: ReadonlyArray<TextLine>) {
  const own = yield* indonesian(lines, "REPORT OF OWNERSHIP OR ANY CHANGES")
  const found = yield* fieldsOf(own, aksesLabelled, AKSES_LAST)
  const transactions = yield* aksesTransactions(own)
  if (Option.isNone(found) || Option.isNone(transactions)) return Option.none()
  const fields = found.value
  const number = (label: string) => numberOf(fields.get(label))
  return Option.some([
    {
      holder: fields.get(AKSES_HOLDER) ?? "",
      stock_code: null,
      is_director_or_commissioner:
        fields.get("Anggota Direksi/Dewan Komisaris") === "Ya",
      shares_before: yield* number("Jumlah Saham Sebelum Transaksi"),
      shares_after: yield* number("Jumlah Saham Setelah Transaksi"),
      voting_pct_before: yield* number("Hak Suara Sebelum Transaksi"),
      voting_pct_after: yield* number(AKSES_LAST),
      transactions: transactions.value,
    } satisfies Report,
  ])
})

// The reports of `attachment` when it is one of the two forms; none when it
// is another layout, or a form whose fields, holder or table rows the rules
// can't read.
export const formReports = Effect.fnUntraced(function* ({
  text,
  lines,
}: AttachmentText) {
  const reports: Option.Option<ReadonlyArray<Report>> = text.includes(
    `${AKSES_HOLDER}  :`
  )
    ? yield* akses(lines)
    : text.includes(HOLDER)
      ? yield* ereport(lines)
      : Option.none()
  return Option.filter(
    reports,
    (all) => all.length > 0 && all.every(({ holder }) => holder !== "")
  )
})
