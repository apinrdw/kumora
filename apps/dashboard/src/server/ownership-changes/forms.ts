// The two machine-made ownership-change forms, read by plain rules from our
// PDF reader's text (./filing-text.ts): KSEI's AKSes form, which a holder
// files from December 2025 on, and IDX's e-reporting form, which a company
// filed until then. Each is in Indonesian, then again in English, which is
// skipped. Any other layout is none of theirs, and goes to Workers AI.
// The rule reader that drafted the probe's answers shows the layouts and
// their wrinkles (docs/research/xai-ownership-changes/forms.py.txt).
// A change to what these rules answer raises RULES_VERSION (./version.ts).
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
import { Effect, Option } from "effect"

import type { Report } from "./answer.ts"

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

// Pembelian and Penjualan; any other, such as Lainnya or Pengalihan, is
// other.
const kindOf = Effect.fnUntraced(function* (kind: string) {
  return KINDS[kind.toLowerCase()] ?? "other"
})

// Our reader puts two spaces between the runs of a line.
const cellsOf = Effect.fnUntraced(function* (line: string) {
  return line.split("  ").map((cell) => cell.trim())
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

const OWNERSHIP: Readonly<Record<string, Transaction["ownership"]>> = {
  langsung: "direct",
  "tidak langsung": "indirect",
}

const ownershipOf = Effect.fnUntraced(function* (text: string | undefined) {
  return OWNERSHIP[(text ?? "").trim().toLowerCase()] ?? null
})

// The Indonesian half of `text`: what comes before `english`.
const indonesian = Effect.fnUntraced(function* (text: string, english: string) {
  const at = text.indexOf(english)
  return at === -1 ? text : text.slice(0, at)
})

// Our reader's line between two pages (./filing-text.ts).
const PAGE_BREAK = "--- page ---"

// A line that opens a field: its label and the value on its line.
type Labelled = Option.Option<readonly [label: string, value: string]>

// A form's fields, by label: a line that opens with a label starts a field,
// and each line after it that opens with none continues its value, as a
// wrapped name or purpose does, blank lines and page breaks aside. `last` is
// the form's last field, whose line closes them: what follows it is a
// table's or the letter's. None when `last` isn't there, as then no field's
// end can be told.
const fieldsOf = Effect.fnUntraced(function* (
  lines: ReadonlyArray<string>,
  labelled: (line: string) => Effect.Effect<Labelled>,
  last: string
) {
  const fields = new Map<string, string>()
  let open: string | undefined
  for (const line of lines) {
    if (line.trim() === "" || line === PAGE_BREAK) continue
    const opened = yield* labelled(line)
    if (Option.isSome(opened)) {
      const [label, value] = opened.value
      if (label === last) return Option.some(fields.set(label, value))
      open = label
      fields.set(label, value)
    } else if (open !== undefined)
      fields.set(open, `${fields.get(open) ?? ""} ${line.trim()}`.trim())
  }
  return Option.none()
})

// A field's value, null for none or a dash.
const valueOf = Effect.fnUntraced(function* (value: string | undefined) {
  return value === undefined || value === "" || value === "-" ? null : value
})

const DIRECTORS = new Set(["direksi", "komisaris", "dewan komisaris"])

type TableTransaction = Omit<Transaction, "ownership" | "purpose">

// A holder's transactions in the e-reporting form's table: kind, price,
// date and shares a line.
const tableTransactions = Effect.fnUntraced(function* (
  lines: ReadonlyArray<string>
) {
  const transactions: Array<TableTransaction> = []
  for (const line of lines) {
    const cells = yield* cellsOf(line)
    const [kind, price, date, shares] = cells
    if (cells.length !== 4 || kind === undefined || !/^[A-Z][a-z]+$/.test(kind))
      continue
    const day = yield* longDate(date)
    const count = yield* numberOf(shares)
    if (day === null || count === null) continue
    transactions.push({
      kind: yield* kindOf(kind),
      shares: count,
      price_rp: yield* numberOf(price),
      date: day,
    })
  }
  return transactions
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
// be told apart.
const ereportHolder = Effect.fnUntraced(function* (
  block: ReadonlyArray<string>
) {
  const found = yield* fieldsOf(block, ereportLabelled, EREPORT_LAST)
  if (Option.isNone(found)) return Option.none()
  const fields = found.value
  const number = (label: string) => numberOf(fields.get(label))
  const ownership = yield* ownershipOf(fields.get(EREPORT_LAST))
  const purpose = yield* valueOf(fields.get("Tujuan Transaksi"))
  const table = yield* tableTransactions(block)
  const transactions =
    table.length > 0 ? table : yield* fieldTransactions(fields)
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
// Kategori; none when a block's fields can't be told apart.
const ereport = Effect.fnUntraced(function* (text: string) {
  const lines = (yield* indonesian(text, "Go To Indonesian Page")).split("\n")
  const starts = lines.flatMap((line, at) =>
    /^Kategori(?: {2}|:)/.test(line) ? [at] : []
  )
  return Option.all(
    yield* Effect.forEach(starts, (start, index) =>
      ereportHolder(lines.slice(start, starts[index + 1]))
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

const AMOUNT = /^\d[\d.]*,\d\d$/

// The first cell of `lines` as `pattern` matches it, nearest first.
const nearest = Effect.fnUntraced(function* (
  lines: ReadonlyArray<string>,
  pattern: RegExp
) {
  for (const line of lines)
    for (const cell of yield* cellsOf(line)) {
      const found = pattern.exec(cell)
      if (found !== null) return found
    }
  return null
})

// A date in AKSes's table, as 02-Des-2025, wrapped over its row and the
// lines around it: its day in the row or above, its month too, its year in
// the row or below.
const aksesDate = Effect.fnUntraced(function* (
  row: string,
  above: ReadonlyArray<string>,
  below: ReadonlyArray<string>
) {
  const day = (yield* nearest([row, ...above], /^(\d\d)-/))?.[1]
  const month = (yield* nearest(
    [row, ...above],
    /^(?:\d\d-)?([A-Z][a-z]{2})-/
  ))?.[1]
  const year = yield* nearest(
    [row, ...below],
    /^(?:\d\d-[A-Z][a-z]{2}-)?(20\d\d)$/
  )
  if (day === undefined || month === undefined || year === null) return null
  return yield* isoDate(
    Number(year[1]),
    SHORT_MONTHS[month.toLowerCase()],
    Number(day)
  )
})

// A piece of a date in AKSes's table: 16-Des-, 09-, Des- or 2025.
const DATE_PIECE = /^(?:\d\d-[A-Z][a-z]{2}-|\d\d-|[A-Z][a-z]{2}-|20\d\d)$/

// The purpose is the table's last column, after the date: the cells of
// `lines` that follow each line's piece of the date.
const purposePieces = Effect.fnUntraced(function* (
  lines: ReadonlyArray<string>
) {
  const pieces: Array<string> = []
  for (const line of lines) {
    const cells = yield* cellsOf(line)
    const at = cells.findIndex((cell) => DATE_PIECE.test(cell))
    if (at !== -1) pieces.push(...cells.slice(at + 1))
  }
  return pieces
})

// A row's purpose: the cells past its price, a piece of the date aside,
// joined with those wrapped onto the lines that hold the date's other
// pieces. Null when the row holds none: a purpose wrapped only onto lines
// without a piece of the date can't be told from the cells beside it.
const aksesPurpose = Effect.fnUntraced(function* (
  pastPrice: ReadonlyArray<string>,
  above: ReadonlyArray<string>,
  below: ReadonlyArray<string>
) {
  const own = DATE_PIECE.test(pastPrice[0] ?? "")
    ? pastPrice.slice(1)
    : pastPrice
  if (own.length === 0 || own.join("") === "-") return null
  return [
    ...(yield* purposePieces([...above].reverse())),
    ...own,
    ...(yield* purposePieces(below)),
  ].join(" ")
})

// A row of AKSes's table opens with its kind, then Ya or Tidak for a
// repurchase agreement, and holds an amount.
const isAksesRow = Effect.fnUntraced(function* (
  [kind = "", repo]: ReadonlyArray<string>,
  amount: number
) {
  return (
    /^[A-Z][a-z]+$/.test(kind) &&
    (repo === "Ya" || repo === "Tidak") &&
    amount !== -1
  )
})

// A status wrapped off its row leaves "Tidak" above it and "Langsung" below.
const wrappedStatus = Effect.fnUntraced(function* (
  above: string | undefined,
  below: string | undefined
) {
  return (yield* cellsOf(above ?? ""))[0] === "Tidak" &&
    (yield* cellsOf(below ?? ""))[0] === "Langsung"
    ? "indirect"
    : null
})

// A row of AKSes's table, its other cells wrapped over the lines above and
// below.
const aksesTransaction = Effect.fnUntraced(function* (
  lines: ReadonlyArray<string>,
  at: number
) {
  const row = lines[at] ?? ""
  const cells = yield* cellsOf(row)
  const amount = cells.findIndex((cell) => AMOUNT.test(cell))
  if (!(yield* isAksesRow(cells, amount))) return null
  const [kind = "", , status] = cells
  const above = lines.slice(Math.max(0, at - 3), at).reverse()
  const below = lines.slice(at + 1, at + 4)
  return {
    kind: yield* kindOf(kind),
    ownership:
      (yield* ownershipOf(status)) ??
      (yield* wrappedStatus(above[0], below[0])),
    shares: yield* numberOf(cells[amount]),
    price_rp: yield* numberOf(cells[amount + 1]),
    date: yield* aksesDate(row, above, below),
    purpose: yield* aksesPurpose(cells.slice(amount + 2), above, below),
  } satisfies Transaction
})

const AKSES_HOLDER = "Nama (sesuai SID)"

// KSEI's AKSes form: one holder, its fields, then its table; none when its
// fields can't be told apart.
const akses = Effect.fnUntraced(function* (text: string) {
  const lines = (yield* indonesian(
    text,
    "REPORT OF OWNERSHIP OR ANY CHANGES"
  )).split("\n")
  const found = yield* fieldsOf(lines, aksesLabelled, AKSES_LAST)
  if (Option.isNone(found)) return Option.none()
  const fields = found.value
  const number = (label: string) => numberOf(fields.get(label))
  const transactions: Array<Transaction> = []
  for (const at of lines.keys()) {
    const transaction = yield* aksesTransaction(lines, at)
    if (transaction !== null) transactions.push(transaction)
  }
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
      transactions,
    } satisfies Report,
  ])
})

// The reports of `text` when it is one of the two forms; none when it is
// another layout, or a form whose fields or holder the rules can't read.
export const formReports = Effect.fnUntraced(function* (text: string) {
  const reports: Option.Option<ReadonlyArray<Report>> = text.includes(
    `${AKSES_HOLDER}  :`
  )
    ? yield* akses(text)
    : text.includes(HOLDER)
      ? yield* ereport(text)
      : Option.none()
  return Option.filter(
    reports,
    (all) => all.length > 0 && all.every(({ holder }) => holder !== "")
  )
})
