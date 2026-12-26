// What insider net buying (GLOSSARY.md) left out, in words: each reason named
// once, for the Net buying table's line and for a row's tag in the list.
import { Effect } from "effect"

import type { Counting, LeftOutReason } from "@/domain/net-buying"
import { plain } from "@/lib/format"
import { dayDateLabel } from "@/lib/stock-page-display"

const REASON: Record<LeftOutReason, string> = {
  "not-adding-up": "not adding up",
  replaced: "replaced by a later report",
  repo: "repo",
  "share-lending": "share lending",
  collateral: "collateral move",
  restructuring: "restructuring",
  "pay-in-shares": "pay in shares",
  "share-offer": "tender, rights, buyback or similar",
  "other-transaction": "other transaction",
  unstated: "zero or unstated shares",
}

// What joins "2 reports" to a reason: none for one of the report as a whole.
const JOIN: Record<LeftOutReason, string> = {
  "not-adding-up": "",
  replaced: "",
  repo: "with a ",
  "share-lending": "with ",
  collateral: "with a ",
  restructuring: "with a ",
  "pay-in-shares": "with ",
  "share-offer": "with a ",
  "other-transaction": "with an ",
  unstated: "with ",
}

/** What follows "2 reports" in the table's line: "with a repo" */
export const leftOutOfReports = (reason: LeftOutReason) =>
  Effect.succeed(`${JOIN[reason]}${REASON[reason]}`)

/**
 * A row's tag for what `counting` left out of its `transactions`: "Some not
 * counted", "Repo, pay in shares", and a sentence with both; undefined when
 * nothing was.
 */
export const notCounted = Effect.fnUntraced(function* (
  { reasons, counted, replacedOn }: Counting,
  transactions: number
) {
  if (reasons.length === 0) return undefined
  const named = yield* Effect.forEach(reasons, (reason) =>
    reason === "replaced" && replacedOn !== undefined
      ? Effect.map(
          dayDateLabel(replacedOn),
          (day) => `replaced by the report of ${day}`
        )
      : Effect.succeed(REASON[reason])
  )
  const why = named.join(", ")
  return {
    label: counted === 0 ? "Not counted" : "Some not counted",
    reasons: `${why.charAt(0).toUpperCase()}${why.slice(1)}`,
    detail:
      counted === 0
        ? `Net buying doesn't count this report: ${why}.`
        : `Insider trades: ${yield* plain(counted)} of this report's ${yield* plain(transactions)} transactions. Not counted: ${why}.`,
  }
})

/**
 * What a row marked Not adding up says: which of its figures contradict each
 * other and whether its shares count, or neither for a report nothing judged.
 */
export const notAddingUpText = Effect.fnUntraced(function* (
  counting: Counting | undefined,
  transactions: number
) {
  const asFiled = "Its figures are shown as filed."
  if (counting === undefined)
    return `The ownership change's shares or dates don't reconcile. ${asFiled}`
  if (counting.reasons.includes("not-adding-up"))
    return `The ownership change's shares don't reconcile. ${asFiled}\nIts shares don't count toward net buying.`
  const left = yield* notCounted(counting, transactions)
  return `A transaction's date in the ownership change doesn't reconcile. ${asFiled}\n${left?.detail ?? "Its shares count toward net buying, which covers the last year."}`
})
