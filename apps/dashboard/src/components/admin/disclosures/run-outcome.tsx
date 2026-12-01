import { RunStatus, StatusMark } from "@/components/admin/archive/archive-card"
import type { RunOutcome } from "@/server/archive/run"

/** How a disclosure run ended. A partial one that only spent its budget is
 * neutral: nothing went wrong. */
export function DisclosureRunOutcome({
  outcome,
  budgetSpent,
}: {
  outcome: RunOutcome
  budgetSpent: boolean
}) {
  return budgetSpent ? (
    <StatusMark label="Partial, budget spent" className="text-neutral" />
  ) : (
    <RunStatus outcome={outcome} />
  )
}
