// Reads of the KSEI coverage (coverage.ts). Free of server imports, so the
// page's components can use them.
import { Effect } from "effect"

import type {
  AbsentMonth,
  HeldMonth,
  KseiCoverage,
  KseiMonth,
} from "./coverage.ts"

// Its months, oldest first.
export const coverageMonths = Effect.fnUntraced(function* ({
  years,
}: KseiCoverage) {
  return years.flatMap(({ months }) => months.filter((month) => month !== null))
})

// `month` as the archive holds or lacks it, the other null.
export const heldOrAbsent = (
  month: KseiMonth
): Effect.Effect<
  | { readonly held: HeldMonth; readonly absent: null }
  | { readonly held: null; readonly absent: AbsentMonth }
> =>
  Effect.succeed(
    "versions" in month
      ? { held: month, absent: null }
      : { held: null, absent: month }
  )
