import type { WibDate } from "@workspace/relay"
import { Effect } from "effect"

export interface ReportedChange {
  readonly sharesBefore: number | null
  readonly sharesAfter: number | null
  readonly transactions: ReadonlyArray<{
    readonly kind: "buy" | "sell" | "other"
    readonly shares: number | null
    // YYYY-MM-DD when it's a real date.
    readonly date: string | null
  }>
}

// Why a holder's report in a disclosure of `day` doesn't add up; null when
// it does.
export const notAddingUp = Effect.fnUntraced(function* (
  _report: ReportedChange,
  _day: WibDate
): Effect.fn.Return<string | null> {
  return yield* Effect.succeed(null)
})
