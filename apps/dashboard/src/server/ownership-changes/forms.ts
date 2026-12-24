// The two machine-made ownership-change forms, read by plain rules from our
// PDF reader's lines (./attachment-text.ts): KSEI's AKSes form, which a holder
// files from December 2025 on, and IDX's e-reporting form, which a company
// filed until then. Each is in Indonesian, then again in English, which is
// skipped. Any other layout is none of theirs, and goes to Workers AI.
// A field is read with the lines it wraps onto, up to the next field or what
// follows the form's fields; a table's cell from the runs under its column's
// header, by their x, never by their order in a line. A value the form
// states as none (blank, a dash, Tidak Ada) is null, but for a figure, which
// both forms always state; any other is read by its field's rule or the form
// is unreadable, as is a form missing a field it reads or the end of its
// fields, and a row whose runs can't all be placed: the form is then none of
// theirs, so no row is stored half-read and no stated value is stored as
// none. Every field is read through `stated` or `required`, which fail on a
// missing label, so a missing field never reads as one stated as none; only
// a form with no table and none of the four transaction fields reads as no
// transaction.
// The rule reader that drafted the probe's answers shows the layouts and
// their wrinkles (docs/research/xai-ownership-changes/forms.py.txt).
// A change to what these rules answer raises RULES_VERSION (./version.ts).
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
import { Effect, Option, Schema } from "effect"

import type { TextRun } from "../holdings/pdf-content.ts"
import type { Report } from "./answer.ts"
import type { AttachmentText, TextLine } from "./attachment-text.ts"

type Transaction = Report["transactions"][number]

// Why the rules can't read a form whole: a part of it missing, or a value it
// states that its field's rule can't read. formReports reads it as another
// layout.
class FormUnreadable extends Schema.TaggedError<FormUnreadable>()(
  "FormUnreadable",
  { reason: Schema.String }
) {}

const unreadable = (reason: string) => new FormUnreadable({ reason })

// A value the forms state as none: blank, a dash, or Tidak Ada (none).
const ABSENT = /^(?:-?|tidak ada)$/i

// A field's or cell's text, read by its rule; null when it isn't the
// rule's.
type Read<A> = (text: string) => Effect.Effect<A | null>

// A table cell's `text` read by `read`, null when the form states none.
// Fails when it states one that `read` can't read (null): never read as
// none. A cell is there even when blank; a field may not be, so a field is
// read by `stated`, which tells the two apart.
const statedCell = <A>(text: string, read: Read<A>) =>
  Effect.gen(function* () {
    const value = text.trim()
    if (ABSENT.test(value)) return null
    return (
      (yield* read(value)) ?? (yield* unreadable(`"${value}" doesn't read`))
    )
  })

// A table cell's `text` read by `read`. Fails when the form states none, or
// one that `read` can't read.
const requiredCell = <A>(text: string, read: Read<A>) =>
  Effect.flatMap(statedCell(text, read), (found) =>
    found === null ? unreadable("A value is missing") : Effect.succeed(found)
  )

// Text as itself: a name or a purpose.
const asText = Effect.fnUntraced(function* (text: string) {
  return text
})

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

// A kind as the e-reporting form writes it; null when it isn't one word.
const ereportKind = Effect.fnUntraced(function* (kind: string) {
  return KIND.test(kind) ? yield* kindOf(kind) : null
})

// An Indonesian number, as 1.000.000 or 4.173,325 or 0,00222%%; null when
// it isn't one.
const numberOf = Effect.fnUntraced(function* (text: string) {
  const plain = text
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

// A date `pattern` matches as its day, month and year, the month named as
// in `months`; null when it doesn't match.
const dateBy = (pattern: RegExp, months: Readonly<Record<string, number>>) =>
  Effect.fnUntraced(function* (text: string) {
    const [, day, month, year] = pattern.exec(text) ?? []
    if (day === undefined || month === undefined || year === undefined)
      return null
    return yield* isoDate(
      Number(year),
      months[month.toLowerCase()],
      Number(day)
    )
  })

// "31 Oktober 2023", as IDX's form writes a date.
const longDate = dateBy(/^(\d{1,2}) ([A-Za-z]+) (\d{4})$/, MONTHS)

// "02-Des-2025", as AKSes writes a date.
const shortDate = dateBy(/^(\d\d)-([A-Z][a-z]{2})-(20\d\d)$/, SHORT_MONTHS)

const OWNERSHIP: Readonly<Record<string, Transaction["ownership"]>> = {
  langsung: "direct",
  "tidak langsung": "indirect",
}

const ownershipOf = Effect.fnUntraced(function* (text: string) {
  return OWNERSHIP[text.toLowerCase()] ?? null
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

// A form's fields, by label, from `lines`, its field block, which its
// reader cuts at what it knows follows the block: a line that opens with a
// label starts a field, and each line after it that opens with none
// continues its value, as a wrapped name, purpose or figure does, page
// breaks aside, up to the block's end. The last field reads by the same
// rule as the others.
const fieldsOf = Effect.fnUntraced(function* (
  lines: ReadonlyArray<TextLine>,
  labelled: (line: string) => Effect.Effect<Labelled>
) {
  const fields = new Map<string, string>()
  let open: string | undefined
  for (const { text } of lines) {
    const opened = yield* labelled(text)
    if (Option.isSome(opened)) {
      const [label, value] = opened.value
      open = label
      fields.set(label, value)
    } else if (open !== undefined)
      fields.set(open, `${fields.get(open) ?? ""} ${text}`.trim())
  }
  return fields
})

// The value of the field `label`; unreadable when the form has no such
// field, so a field missing never reads as one stated as none.
const fieldOf = Effect.fnUntraced(function* (
  fields: ReadonlyMap<string, string>,
  label: string
) {
  const value = fields.get(label)
  return value ?? (yield* unreadable(`The form has no ${label}`))
})

// The field `label` of `fields`, read by `read`, null when the form states
// none. Unreadable when the form has no such field, or states a value that
// `read` can't read.
const stated = <A>(
  fields: ReadonlyMap<string, string>,
  label: string,
  read: Read<A>
) => Effect.flatMap(fieldOf(fields, label), (value) => statedCell(value, read))

// The field `label` of `fields`, read by `read`. Unreadable when the form
// has no such field, states none, or states a value `read` can't read.
const required = <A>(
  fields: ReadonlyMap<string, string>,
  label: string,
  read: Read<A>
) =>
  Effect.flatMap(fieldOf(fields, label), (value) => requiredCell(value, read))

// The figure in the field `label`, shares or a percentage before or after,
// which both forms always state: each of the 130 reports the rules read
// from 150 real attachments states all four (measured). Unreadable when
// it's missing, blank or doesn't read.
const figureOf = Effect.fnUntraced(function* (
  fields: ReadonlyMap<string, string>,
  label: string
) {
  return yield* required(fields, label, numberOf)
})

// A run's text, trimmed.
const textOf = Effect.fnUntraced(function* (run: TextRun) {
  return run.text.trim()
})

// The e-reporting form's Kategori, by whether its holder is a director or
// commissioner. Of the 53 holders in 50 sampled forms and the probe's
// files, 25 were Direksi, 8 Komisaris and 20 Termasuk >5% (measured);
// Dewan Komisaris is the probe's rule reader's, and Pemegang Saham a
// holder's category the review named.
const KATEGORI = new Map([
  ["direksi", true],
  ["komisaris", true],
  ["dewan komisaris", true],
  ["termasuk >5%", false],
  ["pemegang saham", false],
])

// A Kategori of either list; null when it's of neither.
const kategoriOf = Effect.fnUntraced(function* (text: string) {
  return KATEGORI.get(text.toLowerCase()) ?? null
})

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
// middle is nearest its own: its kind, price, date and shares. Unreadable
// when a cell doesn't read; only a price may be none.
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
  const cell = (at: number) => (cells[at] ?? []).join(" ")
  return {
    kind: yield* requiredCell(cell(0), ereportKind),
    shares: yield* requiredCell(cell(3), numberOf),
    price_rp: yield* statedCell(cell(1), numberOf),
    date: yield* requiredCell(cell(2), longDate),
  } satisfies TableTransaction
})

// A holder's transactions in the e-reporting form's table: every line from
// its header to the next field a row. Empty when the block has no table;
// unreadable when a row doesn't read.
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
    transactions.push(yield* ereportRow(line, middles))
  }
  return transactions
})

// The third template's transaction fields, which a form with no table has
// all of or none of: of the 53 holders in 50 sampled forms and the probe's
// files, 51 have a table, one all four fields (BBKP) and one none, as it
// reports no transaction (measured).
const FIELD_TRANSACTION = [
  "Jenis Transaksi",
  "Jumlah Saham yang ditransaksikan",
  "Harga Transaksi",
  "Tanggal Transaksi",
]

// The third template's transaction: a field each. None when the form has
// none of its fields, or states none of them; unreadable when it lacks some
// of them, or states one without its kind or shares.
const fieldTransactions = Effect.fnUntraced(function* (
  fields: ReadonlyMap<string, string>
) {
  if (!FIELD_TRANSACTION.some((label) => fields.has(label))) return []
  const transaction = {
    kind: yield* stated(fields, "Jenis Transaksi", ereportKind),
    shares: yield* stated(fields, "Jumlah Saham yang ditransaksikan", numberOf),
    price_rp: yield* stated(fields, "Harga Transaksi", numberOf),
    date: yield* stated(fields, "Tanggal Transaksi", longDate),
  }
  const { kind, shares } = transaction
  if (Object.values(transaction).every((value) => value === null)) return []
  if (kind === null || shares === null)
    return yield* unreadable("A transaction states no kind or shares")
  return [{ ...transaction, kind, shares } satisfies TableTransaction]
})

const HOLDER = "Nama Pemegang Saham"

const EREPORT_OWNERSHIP = "Status Kepemilikan Saham"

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
  EREPORT_OWNERSHIP,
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

// One holder's block of IDX's e-reporting form; unreadable when a field it
// reads is missing, or a value or a row of its table doesn't read.
const ereportHolder = Effect.fnUntraced(function* (
  block: ReadonlyArray<TextLine>
) {
  const fields = yield* fieldsOf(block, ereportLabelled)
  const table = yield* tableTransactions(block)
  const figure = (label: string) => figureOf(fields, label)
  const ownership = yield* stated(fields, EREPORT_OWNERSHIP, ownershipOf)
  const purpose = yield* stated(fields, "Tujuan Transaksi", asText)
  const transactions =
    table.length > 0 ? table : yield* fieldTransactions(fields)
  return {
    holder: yield* required(fields, HOLDER, asText),
    stock_code: null,
    is_director_or_commissioner: yield* stated(fields, "Kategori", kategoriOf),
    shares_before: yield* figure("Jumlah Saham Sebelum Transaksi"),
    shares_after: yield* figure("Jumlah Saham Setelah Transaksi"),
    voting_pct_before: yield* figure("Persentase Saham Sebelum Transaksi"),
    voting_pct_after: yield* figure("Persentase Saham Sesudah Transaksi"),
    transactions: transactions.map((transaction) => ({
      ...transaction,
      ownership,
      purpose,
    })),
  } satisfies Report
})

// A line that opens a holder's block of the e-reporting form: its Kategori.
const EREPORT_HOLDER_START = /^Kategori(?: {2}|:)/

// The line that follows the e-reporting form's holders, by its label: the
// letter's closing, its Informasi Lain, or, in the third template, its next
// field. One of them does in every real form the rules read, 41 of a
// 50-form sample and 12 of the probe's files (measured).
const EREPORT_HOLDERS_END =
  /^(?:Demikian untuk diketahui\.|Informasi Lain$|Dampak kejadian, informasi atau fakta)/

// IDX's e-reporting form: a block of fields a holder, each opening at its
// Kategori, up to the line that follows them. Unreadable when nothing
// follows them, as then the last field's end can't be told, or when a block
// can't be read.
const ereport = Effect.fnUntraced(function* (lines: ReadonlyArray<TextLine>) {
  const own = yield* indonesian(lines, "Go To Indonesian Page")
  const first = own.findIndex(({ text }) => EREPORT_HOLDER_START.test(text))
  if (first === -1) return []
  const end = own.findIndex(
    ({ text }, at) => at > first && EREPORT_HOLDERS_END.test(text)
  )
  if (end === -1) return yield* unreadable("Nothing follows the holders")
  const holders = own.slice(first, end)
  const starts = holders.flatMap(({ text }, at) =>
    EREPORT_HOLDER_START.test(text) ? [at] : []
  )
  return yield* Effect.forEach(starts, (start, index) =>
    ereportHolder(holders.slice(start, starts[index + 1]))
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
// each column's words. Unreadable when the headers aren't the form's.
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
  if (headers !== AKSES_COLUMNS.map(([, header]) => header).join("\n"))
    return yield* unreadable("The table's headers aren't the form's")
  return columns.map(({ left }) => left)
})

// Each column's runs in a row `band`, by the columns that start at `lefts`:
// a run belongs to the last that starts left of it, and reaches no further
// than the next one's start. Unreadable when a run can't be placed.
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
      return yield* unreadable(`"${run.text.trim()}" is under no column`)
    cell.push(yield* textOf(run))
  }
  return cells
})

// A row's cells, by column.
type AksesCells = ReadonlyArray<ReadonlyArray<string>>

// A kind as AKSes writes it, maybe wrapped: Pembelian, or Pelaksanaan
// (exercise) Efek Bersifat Ekuitas.
const AKSES_KIND = /^[A-Z][A-Za-z() ]*$/

// A kind as AKSes writes it; null when it isn't one.
const aksesKind = Effect.fnUntraced(function* (kind: string) {
  return AKSES_KIND.test(kind) ? yield* kindOf(kind) : null
})

// A count or price as AKSes writes it; null when it isn't one.
const amountOf = Effect.fnUntraced(function* (text: string) {
  return AMOUNT.test(text) ? yield* numberOf(text) : null
})

// Whether a row is a repurchase agreement, Ya or Tidak; null when neither.
const repoOf = Effect.fnUntraced(function* (text: string) {
  return text === "Ya" || text === "Tidak" ? text : null
})

// A row of AKSes's table, each cell by its own rule. A date is whole, or in
// pieces over lines, as 16-Des- and 2025. Unreadable when its kind, repo,
// status, shares, price or date doesn't read; only a price or purpose may be
// none.
const aksesRow = Effect.fnUntraced(function* (cells: AksesCells) {
  const cell = (column: AksesColumn, between = " ") =>
    (cells[AKSES_COLUMNS.findIndex(([name]) => name === column)] ?? []).join(
      between
    )
  yield* requiredCell(cell("repo"), repoOf)
  return {
    kind: yield* requiredCell(cell("kind"), aksesKind),
    ownership: yield* requiredCell(cell("status"), ownershipOf),
    shares: yield* requiredCell(cell("shares"), amountOf),
    price_rp: yield* statedCell(cell("price"), amountOf),
    date: yield* requiredCell(cell("date", ""), shortDate),
    purpose: yield* statedCell(cell("purpose"), asText),
  } satisfies Transaction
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
// or, opening a page with no kind, the rest of the row the page cut.
// Unreadable when a run can't be placed.
const placeAksesRow = Effect.fnUntraced(function* (
  rows: Array<Array<Array<string>>>,
  band: ReadonlyArray<TextLine>,
  table: AksesPage
) {
  if (band[0]?.page !== table.page)
    return yield* unreadable("A row is on a page of no header")
  const cells = yield* aksesCells(band, table.lefts)
  const cut = rows.at(-1)
  if (table.opensPage && cut !== undefined && cells[0]?.length === 0)
    cells.forEach((cell, at) => cut[at]?.push(...cell))
  else rows.push(cells)
})

// The page of AKSes's table that the header `band` opens, with `read` rows
// before it. Unreadable when its headers aren't the form's.
const aksesPage = Effect.fnUntraced(function* (
  band: ReadonlyArray<TextLine>,
  read: number
) {
  return {
    page: band[0]?.page ?? 0,
    lefts: yield* aksesColumns(band),
    opensPage: read > 0,
  } satisfies AksesPage
})

// Where the AKSes table's header is among `bands`, the first band after the
// form's fields; -1 when it has none.
const aksesHeaderAt = Effect.fnUntraced(function* (
  bands: ReadonlyArray<ReadonlyArray<TextLine>>
) {
  for (const [at, band] of bands.entries())
    if (yield* isAksesHeader(band)) return at
  return -1
})

// The rows of AKSes's table, from its header, the first of `bands`, to the
// field after it, each page of it under its own header. Unreadable when a
// header isn't the form's, a run can't be placed, a row doesn't read, or the
// table has no end.
const aksesTransactions = Effect.fnUntraced(function* (
  bands: ReadonlyArray<ReadonlyArray<TextLine>>
) {
  const rows: Array<Array<Array<string>>> = []
  let table: AksesPage | undefined
  for (const band of bands) {
    if (band[0]?.text.startsWith(AKSES_TABLE_END) === true)
      return yield* Effect.forEach(rows, aksesRow)
    if (yield* isAksesHeader(band)) table = yield* aksesPage(band, rows.length)
    else if (table !== undefined) {
      yield* placeAksesRow(rows, band, table)
      table = { ...table, opensPage: false }
    }
  }
  return yield* unreadable(`The table has no ${AKSES_TABLE_END}`)
})

const AKSES_HOLDER = "Nama (sesuai SID)"

// Whether AKSes's holder is a director or commissioner, Ya or Tidak, and
// the next field, Jabatan, on its line when a form wraps it there, as one
// real form does ("Tidak  Jabatan  :"); null when it's neither.
const directorOf = Effect.fnUntraced(function* (text: string) {
  const [, flag] = /^(Ya|Tidak)(?: {2}Jabatan {2}:.*)?$/.exec(text) ?? []
  return flag === undefined ? null : flag === "Ya"
})

// KSEI's AKSes form: one holder, its fields, then its table, whose header
// ends the fields, the last of them included; in all 62 real forms of
// December 2025 it opens the page after them (measured). Unreadable when it
// has no table, a field it reads is missing, a value doesn't read, or its
// table can't be read.
const akses = Effect.fnUntraced(function* (lines: ReadonlyArray<TextLine>) {
  const own = yield* indonesian(lines, "REPORT OF OWNERSHIP OR ANY CHANGES")
  const bands = yield* bandsOf(own)
  const header = yield* aksesHeaderAt(bands)
  if (header === -1) return yield* unreadable("The form has no table")
  const fields = yield* fieldsOf(bands.slice(0, header).flat(), aksesLabelled)
  const transactions = yield* aksesTransactions(bands.slice(header))
  const figure = (label: string) => figureOf(fields, label)
  return [
    {
      holder: yield* required(fields, AKSES_HOLDER, asText),
      stock_code: null,
      is_director_or_commissioner: yield* stated(
        fields,
        "Anggota Direksi/Dewan Komisaris",
        directorOf
      ),
      shares_before: yield* figure("Jumlah Saham Sebelum Transaksi"),
      shares_after: yield* figure("Jumlah Saham Setelah Transaksi"),
      voting_pct_before: yield* figure("Hak Suara Sebelum Transaksi"),
      voting_pct_after: yield* figure("Hak Suara Setelah Transaksi"),
      transactions,
    } satisfies Report,
  ]
})

// The reports of `attachment` when it is one of the two forms; none when it
// is another layout, or a form with no holder, or whose fields, stated values
// or table rows the rules can't read.
export const formReports = Effect.fnUntraced(function* ({
  text,
  lines,
}: AttachmentText) {
  const form = text.includes(`${AKSES_HOLDER}  :`)
    ? akses(lines)
    : text.includes(HOLDER)
      ? ereport(lines)
      : Effect.succeed([])
  return yield* form.pipe(
    Effect.map((reports: ReadonlyArray<Report>) =>
      reports.length > 0 ? Option.some(reports) : Option.none()
    ),
    Effect.catchTag("FormUnreadable", () => Effect.succeed(Option.none()))
  )
})
