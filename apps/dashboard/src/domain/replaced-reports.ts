// Which of a stock's ownership-change reports a later one states again: the
// Replaced reports (GLOSSARY.md), matched within one holder key over every
// report read, whatever its date, on its figures as filed.
//
// Decision: insider net buying counts insider trades alone, each once, on read
// (apps/dashboard/docs/adr/0199-insider-net-buying-counts-insider-trades-alone-each-once-on-read.md)
import { Effect } from "effect"

// What a report is matched by.
export interface FiledReport {
  readonly disclosure: string
  readonly publishedAt: string
  readonly holderKey: string
  readonly sharesBefore: number | null
  readonly sharesAfter: number | null
  // Its disclosure is a correction.
  readonly correction: boolean
  readonly transactions: ReadonlyArray<{
    readonly kind: string
    readonly shares: number | null
    readonly date: string | null
  }>
}

// A report with its transactions told apart by kind, shares and day.
interface Filed<R> {
  readonly report: R
  // How many times it lists each.
  readonly transactions: ReadonlyMap<string, number>
  // All of them, in one order whatever the report's; "" with none.
  readonly all: string
}

const filed = <R extends FiledReport>(report: R) =>
  Effect.sync((): Filed<R> => {
    const names = report.transactions
      .map(({ kind, shares, date }) => `${kind} ${shares} ${date}`)
      .sort()
    const transactions = new Map<string, number>()
    for (const name of names)
      transactions.set(name, (transactions.get(name) ?? 0) + 1)
    return { report, transactions, all: names.join("\n") }
  })

// Whether two stated holdings are the same.
const same = (a: number | null, b: number | null) => a !== null && a === b

const sameHoldings = (a: FiledReport, b: FiledReport) =>
  same(a.sharesBefore, b.sharesBefore) && same(a.sharesAfter, b.sharesAfter)

const sharedBy = (a: Filed<FiledReport>, b: Filed<FiledReport>) => {
  let shared = 0
  for (const [name, times] of a.transactions)
    shared += Math.min(times, b.transactions.get(name) ?? 0)
  return shared
}

// The report of `earlier`, oldest first, that shares the most transactions
// with `mine`; of equals one `free`, then one with its holdings, then the
// latest. None when none shares any.
const mostShared = <R extends FiledReport>(
  mine: Filed<R>,
  earlier: ReadonlyArray<Filed<R>>,
  free: (report: R) => boolean
) =>
  Effect.sync(() => {
    let most: R | undefined
    let highest = 0
    for (const each of earlier) {
      const shared = sharedBy(mine, each)
      if (shared === 0) continue
      const rank =
        shared * 4 +
        Number(free(each.report)) * 2 +
        Number(sameHoldings(mine.report, each.report))
      if (rank < highest) continue
      most = each.report
      highest = rank
    }
    return most
  })

// The report of `earlier`, oldest first, that the correction `mine` corrects:
// the one that shares the most transactions with it; with none shared, the
// latest free one with the same shares before or the same shares after.
const correctedBy = Effect.fnUntraced(function* <R extends FiledReport>(
  mine: Filed<R>,
  earlier: ReadonlyArray<Filed<R>>,
  free: (report: R) => boolean
) {
  const { sharesBefore, sharesAfter } = mine.report
  return (
    (yield* mostShared(mine, earlier, free)) ??
    earlier
      .filter(
        ({ report }) =>
          (same(sharesBefore, report.sharesBefore) ||
            same(sharesAfter, report.sharesAfter)) &&
          free(report)
      )
      .at(-1)?.report
  )
})

// The report of `alike`, those before `report` with its same transactions,
// oldest first, that it repeats: one with its holdings, or the latest when
// it carries on from none of them. A report that starts from the holding
// another ends at is the holder's next one, which can well be the same size.
const repeatedBy = <R extends FiledReport>(
  report: R,
  alike: ReadonlyArray<Filed<R>>,
  free: (report: R) => boolean
) =>
  Effect.sync(() => {
    let carriesOn = false
    let latest: R | undefined
    let twin: R | undefined
    for (const { report: each } of alike) {
      if (same(report.sharesBefore, each.sharesAfter)) carriesOn = true
      else if (free(each)) {
        latest = each
        if (sameHoldings(report, each)) twin = each
      }
    }
    return twin ?? (carriesOn ? undefined : latest)
  })

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

// Each of `reports` a later one replaces, with the one that does. A report
// replaces at most one, and what it matches may itself be replaced already:
// then it replaces the report that stands for that one. Two reports of one
// disclosure never replace each other.
//
// The helpers inside its loops are plain functions: a correction is compared
// with every earlier report of its holder, 22 million pairs at the read's
// bound, which take 1 s so and over 30 s as Effects.
export const replacements = Effect.fnUntraced(function* <R extends FiledReport>(
  reports: ReadonlyArray<R>
) {
  const replacedBy = new Map<R, R>()
  // The report that stands for each replaced one, or one nearer to it.
  const stands = new Map<R, R>()
  const standing = (report: R) => {
    let last = report
    for (let next = stands.get(last); next !== undefined;) {
      last = next
      next = stands.get(last)
    }
    if (last !== report) stands.set(report, last)
    return last
  }
  const holders = new Map<
    string,
    { all: Array<Filed<R>>; alike: Map<string, Array<Filed<R>>> }
  >()
  const oldestFirst = [...reports].sort(
    (a, b) =>
      compare(a.publishedAt, b.publishedAt) ||
      compare(a.disclosure, b.disclosure)
  )
  for (const report of oldestFirst) {
    const mine = yield* filed(report)
    const holder = holders.get(report.holderKey) ?? {
      all: [],
      alike: new Map<string, Array<Filed<R>>>(),
    }
    holders.set(report.holderKey, holder)
    const alike = holder.alike.get(mine.all) ?? []
    holder.alike.set(mine.all, alike)
    const others = (each: Filed<R>) =>
      each.report.disclosure !== report.disclosure
    const free = (each: R) => standing(each).disclosure !== report.disclosure
    const match = report.correction
      ? yield* correctedBy(mine, holder.all.filter(others), free)
      : mine.all === ""
        ? undefined
        : yield* repeatedBy(report, alike.filter(others), free)
    if (match !== undefined && free(match)) {
      const replaced = standing(match)
      replacedBy.set(replaced, report)
      stands.set(replaced, report)
    }
    holder.all.push(mine)
    alike.push(mine)
  }
  return replacedBy as ReadonlyMap<R, R>
})
