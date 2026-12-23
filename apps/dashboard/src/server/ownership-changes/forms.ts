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

// IDX's e-reporting form writes `label  value`, or, in a third template,
// `label: value`.
const fieldOf = Effect.fnUntraced(function* (
  lines: ReadonlyArray<string>,
  label: string
) {
  for (const line of lines)
    if (line.startsWith(label)) {
      const rest = line.slice(label.length)
      const value = /^(?: {2}|: ?)(.*)$/.exec(rest)?.[1]
      if (value !== undefined) return value.trim()
    }
  return undefined
})

// A value that runs on over the next lines, which start lowercase.
const longFieldOf = Effect.fnUntraced(function* (
  lines: ReadonlyArray<string>,
  label: string
) {
  for (const [at, line] of lines.entries()) {
    const first = yield* fieldOf([line], label)
    if (first === undefined) continue
    let value = first
    for (const next of lines.slice(at + 1)) {
      if (!/^[a-z]/.test(next)) break
      value += ` ${next}`
    }
    return value === "" || value === "-" ? null : value
  }
  return null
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
  lines: ReadonlyArray<string>
) {
  const kind = yield* fieldOf(lines, "Jenis Transaksi")
  const shares = yield* numberOf(
    yield* fieldOf(lines, "Jumlah Saham yang ditransaksikan")
  )
  if (kind === undefined || shares === null) return []
  return [
    {
      kind: yield* kindOf(kind),
      shares,
      price_rp: yield* numberOf(yield* fieldOf(lines, "Harga Transaksi")),
      date: yield* longDate(yield* fieldOf(lines, "Tanggal Transaksi")),
    } satisfies TableTransaction,
  ]
})

const HOLDER = "Nama Pemegang Saham"

// One holder's block of IDX's e-reporting form.
const ereportHolder = Effect.fnUntraced(function* (
  block: ReadonlyArray<string>
) {
  const field = (label: string) => fieldOf(block, label)
  const number = (label: string) => Effect.flatMap(field(label), numberOf)
  const ownership = yield* ownershipOf(yield* field("Status Kepemilikan Saham"))
  const purpose = yield* longFieldOf(block, "Tujuan Transaksi")
  const table = yield* tableTransactions(block)
  const transactions =
    table.length > 0 ? table : yield* fieldTransactions(block)
  return {
    holder: (yield* field(HOLDER)) ?? "",
    stock_code: null,
    is_director_or_commissioner: DIRECTORS.has(
      ((yield* field("Kategori")) ?? "").toLowerCase()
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
  } satisfies Report
})

// IDX's e-reporting form: a block of fields a holder, each opening at its
// Kategori.
const ereport = Effect.fnUntraced(function* (text: string) {
  const lines = (yield* indonesian(text, "Go To Indonesian Page")).split("\n")
  const starts = lines.flatMap((line, at) =>
    /^Kategori(?: {2}|:)/.test(line) ? [at] : []
  )
  return yield* Effect.forEach(starts, (start, index) =>
    ereportHolder(lines.slice(start, starts[index + 1]))
  )
})

// AKSes's `label  : value`.
const aksesField = Effect.fnUntraced(function* (
  lines: ReadonlyArray<string>,
  label: string
) {
  const line = lines.find((each) => each.startsWith(`${label}  :`))
  return line?.slice(label.length + 3).trim()
})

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
// repurchase agreement. Its other cells wrap over the lines above and
// below.
const aksesTransaction = Effect.fnUntraced(function* (
  lines: ReadonlyArray<string>,
  at: number
) {
  const row = lines[at] ?? ""
  const cells = yield* cellsOf(row)
  const [kind = "", repo, status] = cells
  const amount = cells.findIndex((cell) => AMOUNT.test(cell))
  if (!/^[A-Z][a-z]+$/.test(kind) || (repo !== "Ya" && repo !== "Tidak"))
    return null
  if (amount === -1) return null
  const above = lines.slice(Math.max(0, at - 3), at).reverse()
  const below = lines.slice(at + 1, at + 4)
  // A status wrapped off its row leaves "Tidak" above it and "Langsung"
  // below.
  const wrapped =
    (yield* cellsOf(above[0] ?? ""))[0] === "Tidak" &&
    (yield* cellsOf(below[0] ?? ""))[0] === "Langsung"
      ? "indirect"
      : null
  return {
    kind: yield* kindOf(kind),
    ownership: (yield* ownershipOf(status)) ?? wrapped,
    shares: yield* numberOf(cells[amount]),
    price_rp: yield* numberOf(cells[amount + 1]),
    date: yield* aksesDate(row, above, below),
    purpose: yield* aksesPurpose(cells.slice(amount + 2), above, below),
  } satisfies Transaction
})

const AKSES_HOLDER = "Nama (sesuai SID)"

// KSEI's AKSes form: one holder, its fields, then its table.
const akses = Effect.fnUntraced(function* (text: string) {
  const lines = (yield* indonesian(
    text,
    "REPORT OF OWNERSHIP OR ANY CHANGES"
  )).split("\n")
  const field = (label: string) => aksesField(lines, label)
  const number = (label: string) => Effect.flatMap(field(label), numberOf)
  const transactions: Array<Transaction> = []
  for (const at of lines.keys()) {
    const transaction = yield* aksesTransaction(lines, at)
    if (transaction !== null) transactions.push(transaction)
  }
  return [
    {
      holder: (yield* field(AKSES_HOLDER)) ?? "",
      stock_code: null,
      is_director_or_commissioner:
        (yield* field("Anggota Direksi/Dewan Komisaris")) === "Ya",
      shares_before: yield* number("Jumlah Saham Sebelum Transaksi"),
      shares_after: yield* number("Jumlah Saham Setelah Transaksi"),
      voting_pct_before: yield* number("Hak Suara Sebelum Transaksi"),
      voting_pct_after: yield* number("Hak Suara Setelah Transaksi"),
      transactions,
    } satisfies Report,
  ]
})

// The reports of `text` when it is one of the two forms; none when it is
// another layout, or a form whose holder the rules can't find.
export const formReports = Effect.fnUntraced(function* (text: string) {
  const reports: ReadonlyArray<Report> = text.includes(`${AKSES_HOLDER}  :`)
    ? yield* akses(text)
    : text.includes(HOLDER)
      ? yield* ereport(text)
      : []
  return reports.length > 0 && reports.every(({ holder }) => holder !== "")
    ? Option.some(reports)
    : Option.none()
})
