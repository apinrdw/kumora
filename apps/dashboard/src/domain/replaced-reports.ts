// Which of a stock's ownership-change reports a later one states again: the
// Replaced reports (GLOSSARY.md), matched within one holder key over every
// report read, whatever its date, on its figures as filed.
//
// Decision: insider net buying counts insider trades alone, each once, on read
// (apps/dashboard/docs/adr/0199-insider-net-buying-counts-insider-trades-alone-each-once-on-read.md)
import { Effect } from "effect"

import { groupBy } from "../lib/group-by.ts"
import type { DisclosureKey } from "../server/disclosures/key.ts"
import type { HolderKey } from "./holdings.ts"

// What a report is matched by.
export interface FiledReport {
  readonly disclosure: DisclosureKey
  readonly publishedAt: string
  readonly holderKey: HolderKey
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

// How well a report matches an earlier one: 0 not at all, and of two the
// higher is the better match.
type Rank = (mine: Filed<FiledReport>, each: Filed<FiledReport>) => number

// A correction's: by how many transactions the two share, then whether their
// holdings are the same; with none shared, 1 for the same shares before or
// the same shares after.
const correctionRank: Rank = (mine, each) => {
  const shared = sharedBy(mine, each)
  if (shared > 0)
    return shared * 2 + Number(sameHoldings(mine.report, each.report))
  return Number(
    same(mine.report.sharesBefore, each.report.sharesBefore) ||
      same(mine.report.sharesAfter, each.report.sharesAfter)
  )
}

const sameTransactions = (a: Filed<FiledReport>, b: Filed<FiledReport>) =>
  a.all !== "" && a.all === b.all

// That of `reports` not marked as corrections, which repeat only a report
// with all their transactions: one with their holdings first. One with other
// holdings that starts from the holding such a report ends at is the holder's
// next one, which can well be the same size, and repeats none.
const repeatRank = (
  reports: ReadonlyArray<Filed<FiledReport>>,
  earlier: ReadonlyArray<Filed<FiledReport>>
) =>
  Effect.sync((): Rank => {
    const next = new Set(
      reports.filter((mine) =>
        earlier.some(
          (each) =>
            sameTransactions(mine, each) &&
            same(mine.report.sharesBefore, each.report.sharesAfter)
        )
      )
    )
    return (mine, each) => {
      if (!sameTransactions(mine, each)) return 0
      if (sameHoldings(mine.report, each.report)) return 2
      return next.has(mine) ? 0 : 1
    }
  })

// Each replaced report with the one that replaced it, and which report stands
// for one now: itself, or the last that replaced it in turn.
const makeReplaced = <R extends FiledReport>() =>
  Effect.sync(() => {
    const by = new Map<R, R>()
    // The report that stands for each replaced one, or one nearer to it.
    const nearer = new Map<R, R>()
    const standing = (report: R) => {
      let last = report
      for (let next = nearer.get(last); next !== undefined;) {
        last = next
        next = nearer.get(last)
      }
      if (last !== report) nearer.set(report, last)
      return last
    }
    const replace = (replaced: R, report: R) => {
      by.set(replaced, report)
      nearer.set(replaced, report)
    }
    return { by, standing, replace }
  })
type Replaced<R extends FiledReport> = Effect.Success<
  ReturnType<typeof makeReplaced<R>>
>

// Matches `reports`, one disclosure's of one holder, to those of `earlier`,
// oldest first, together: the best match of any of them first, of equals the
// one with the latest report, and each report once. `best` is the highest
// rank there can be.
//
// A match may itself be replaced already: then the report that stands for it
// is replaced. Once that is one of `reports`, it is taken.
//
// A pass over the pairs for each rank they have, the highest first, rather
// than a sorted list of them: with a transaction in each report,
// the read's bound allows 25 million pairs, too many to hold. A disclosure
// with one report of the holder takes two passes at most.
const matchTogether = <R extends FiledReport>(
  reports: ReadonlyArray<Filed<R>>,
  earlier: ReadonlyArray<Filed<R>>,
  rankOf: Rank,
  best: number,
  { standing, replace }: Replaced<R>
) =>
  Effect.sync(() => {
    const latestFirst = [...earlier].reverse()
    let left = reports
    let rank = best
    while (left.length > 0 && rank > 0) {
      let lower = 0
      left = left.filter((mine) => {
        for (const each of latestFirst) {
          const found = rankOf(mine, each)
          if (found <= lower) continue
          const stands = standing(each.report)
          if (stands.disclosure === mine.report.disclosure) continue
          if (found === rank) {
            replace(stands, mine.report)
            return false
          }
          lower = found
        }
        return true
      })
      rank = lower
    }
  })

// Each of `reports` a later one replaces, with the one that does. A report
// replaces at most one, and two of one disclosure never replace each other.
//
// The helpers inside its loops are plain functions: a correction is compared
// with every earlier report of its holder, 22 million pairs at the read's
// bound with a transaction in each, which take 1 s so and over 30 s as
// Effects.
export const replacements = Effect.fnUntraced(function* <R extends FiledReport>(
  reports: ReadonlyArray<R>
) {
  const replaced = yield* makeReplaced<R>()
  const oldestFirst = [...reports].sort((a, b) => {
    if (a.publishedAt !== b.publishedAt)
      return a.publishedAt < b.publishedAt ? -1 : 1
    if (a.disclosure === b.disclosure) return 0
    return a.disclosure < b.disclosure ? -1 : 1
  })
  const holders = yield* groupBy(oldestFirst, ({ holderKey }) => holderKey)
  for (const all of holders.values()) {
    const earlier: Array<Filed<R>> = []
    const changes = yield* groupBy(all, ({ disclosure }) => disclosure)
    for (const change of changes.values()) {
      const mine = yield* Effect.forEach(change, filed)
      const most = Math.max(
        ...change.map(({ transactions }) => transactions.length)
      )
      yield* change[0]?.correction === true
        ? matchTogether(mine, earlier, correctionRank, most * 2 + 1, replaced)
        : matchTogether(
            mine,
            earlier,
            yield* repeatRank(mine, earlier),
            2,
            replaced
          )
      earlier.push(...mine)
    }
  }
  return replaced.by as ReadonlyMap<R, R>
})
