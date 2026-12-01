// The sector run's Run now, which runs it inline
// (../../../server/admin/sectors.ts). The Sectors row and the sector run's
// attention item share one run in progress, so each disables both.
import { IconPlayerPlay } from "@tabler/icons-react"
import { useHydrated } from "@tanstack/react-router"
import { clientRuntime } from "@workspace/client"
import { loadServerFn } from "@workspace/server/loader"
import { cn } from "@workspace/ui/lib/utils"
import { Effect, Exit } from "effect"
import { useState } from "react"

import {
  OutcomeLine,
  useAccountAction,
  type Outcome,
} from "@/components/account/account-section"
import {
  InProgressNote,
  QUIET,
  RowActionLabel,
} from "@/components/admin/archive/row-action"
import { KButton } from "@/components/k"
import { runSectorSyncNowFn } from "@/server/admin/sectors.functions"
import type { RecordedSectorRun } from "@/server/sectors/sync"
import type { Attention } from "@/server/shareholding/archive-status"

// Up to the 90 % gate's ~94 profiles can be skipped; ten name the cause.
const SKIPPED_SHOWN = 10

/** A run's skipped profiles, as a sentence lists them. */
export const skippedList = Effect.fnUntraced(function* (
  skipped: ReadonlyArray<string>
) {
  return skipped.length <= SKIPPED_SHOWN
    ? skipped.join(", ")
    : `${skipped.slice(0, SKIPPED_SHOWN).join(", ")} and ${skipped.length - SKIPPED_SHOWN} more`
})

const outcomeOf = Effect.fnUntraced(function* (
  run: RecordedSectorRun
): Effect.fn.Return<Outcome> {
  switch (run._tag) {
    case "Replaced":
      return {
        _tag: "Done",
        message:
          run.skipped.length === 0
            ? `Replaced ${run.rows} rows.`
            : `Replaced ${run.rows} rows, skipping ${yield* skippedList(run.skipped)}.`,
      }
    case "Kept":
      return { _tag: "Failed", message: `Kept the table: ${run.reason}` }
    case "Failed":
      return { _tag: "Failed", message: run.message }
  }
})

const runNow: Effect.Effect<Outcome> = Effect.flatMap(
  Effect.exit(loadServerFn(runSectorSyncNowFn)),
  Exit.match({
    onSuccess: outcomeOf,
    onFailure: () =>
      Effect.succeed<Outcome>({
        _tag: "Failed",
        message: "Couldn't run the sector run. Try again.",
      }),
  })
)

// Where an action sits: its outcome shows where it was pressed.
type Place = "row" | "attention" | "missed"

/** The page's one sector run. Its outcome shows in the row when `attention`
 * no longer lists the item it was pressed in. */
export function useSectorRun(attention: ReadonlyArray<Attention>) {
  const { pending, outcome, run } = useAccountAction()
  const [pressed, setPressed] = useState<Place>("row")
  const listed = attention.some((each) =>
    each._tag === "MissedRun"
      ? pressed === "missed" && each.job === "sectors"
      : pressed === "attention" && each._tag === "Sectors"
  )
  return {
    pending,
    outcome: { place: listed ? pressed : "row", says: outcome },
    start: (place: Place) => {
      setPressed(place)
      clientRuntime.runFork(run(runNow))
    },
  }
}

export type SectorRunNow = ReturnType<typeof useSectorRun>

/** Run now, quiet in the row and outlined in an attention item. */
export function SectorRunAction({
  sectorRun: { pending, outcome, start },
  place,
}: {
  sectorRun: SectorRunNow
  place: Place
}) {
  const hydrated = useHydrated()
  return (
    <div className="flex flex-col items-end gap-1 text-right">
      <KButton
        icon={IconPlayerPlay}
        variant={place === "row" ? "ghost" : "secondary"}
        className={cn(
          "data-disabled:pointer-events-none data-disabled:opacity-50",
          place === "row" && QUIET
        )}
        disabled={!hydrated}
        // The run doesn't take the focus.
        focusableWhenDisabled={hydrated}
        loading={pending}
        onClick={() => start(place)}
      >
        <RowActionLabel label="Run now" job="Sectors" />
      </KButton>
      {pending && <InProgressNote />}
      {outcome.place === place && <OutcomeLine outcome={outcome.says} />}
    </div>
  )
}
