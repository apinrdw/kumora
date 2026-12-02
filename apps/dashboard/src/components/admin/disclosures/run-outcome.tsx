import { RunStatus, StatusMark } from "@/components/admin/archive/archive-card"
import type { RunOutcome } from "@/server/archive/run"

/** How a run of the run log ended. A partial disclosure run that only spent its budget is
 * neutral: nothing went wrong. */
export function LoggedRunOutcome({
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
