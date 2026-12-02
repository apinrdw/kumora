// The button that starts a run of an archive.
import { IconPlayerPlay, type TablerIcon } from "@tabler/icons-react"
import { useHydrated } from "@tanstack/react-router"
import { clientRuntime } from "@workspace/client"
import { loadServerFn } from "@workspace/server/loader"
import { Effect, Exit } from "effect"
import { type ReactNode, useState } from "react"

import {
  OutcomeLine,
  useAccountAction,
  type Outcome,
} from "@/components/account/account-section"
import { KButton, type KButtonVariant, KDialog } from "@/components/k"
import { orSignInAgain } from "@/components/market-live/sign-in-again"
import type { RunId } from "@/server/archive/run"

// The badge's words, and why the Disclosures page's Try again is disabled
// (components/admin/disclosures/attachment.tsx). Run now's refusal says the
// same in server/admin/ksei.ts, server/admin/shareholding.ts and
// server/admin/disclosures.ts (`runInProgress`, which refuses a Try again
// too).
export const RUN_IN_PROGRESS = "A run is in progress"

/** What a button asks before it starts a run. */
export interface RunConfirm {
  readonly title: string
  readonly description: string
  readonly confirmLabel: string
}

/**
 * A button that starts a run with `start`, a server function, disabled while
 * a run is in progress. A Conflict from the server reads as the server
 * words it: a run is in progress, or the archive's runs are still being
 * copied into ArchiveDb. A start after the session ended signs in again.
 * With `confirm`, it asks first. `note` says beside it that a run is in
 * progress; a second button beside the first leaves it to the first. With
 * `keepsFocus`, the run that starts doesn't take the focus.
 */
export function RunArchiveButton({
  inProgress,
  start,
  onStarted,
  icon = IconPlayerPlay,
  variant = "primary",
  confirm,
  note = true,
  keepsFocus = false,
  className,
  children,
}: {
  inProgress: boolean
  start: () => Promise<{ readonly id: RunId }>
  // Told the run's id before the page's data reloads.
  onStarted?: (id: RunId) => void
  icon?: TablerIcon
  variant?: KButtonVariant
  confirm?: RunConfirm
  note?: boolean
  keepsFocus?: boolean
  className?: string
  children: ReactNode
}) {
  const hydrated = useHydrated()
  const [asking, setAsking] = useState(false)
  const { pending, outcome, run } = useAccountAction()
  const started: Effect.Effect<Outcome> = Effect.map(
    Effect.exit(
      Effect.tap(orSignInAgain(loadServerFn(start)), ({ id }) =>
        Effect.sync(() => onStarted?.(id))
      )
    ),
    (exit) =>
      Exit.match(exit, {
        onSuccess: ({ id }) => ({ _tag: "Done", message: `Started ${id}.` }),
        onFailure: (cause) => ({
          _tag: "Failed",
          message:
            cause.reasons.flatMap((reason) =>
              reason._tag === "Fail" && reason.error._tag === "Conflict"
                ? [reason.error.message]
                : []
            )[0] ?? "Couldn't start a run. Try again.",
        }),
      })
  )
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-3">
        {note && inProgress && (
          <span className="text-[13px] text-muted-foreground">
            {RUN_IN_PROGRESS}
          </span>
        )}
        <KButton
          icon={icon}
          variant={variant}
          className={className}
          disabled={!hydrated || inProgress}
          focusableWhenDisabled={keepsFocus && hydrated}
          loading={pending}
          title={inProgress ? RUN_IN_PROGRESS : undefined}
          onClick={() =>
            confirm === undefined
              ? clientRuntime.runFork(run(started))
              : setAsking(true)
          }
        >
          {children}
        </KButton>
      </div>
      <OutcomeLine outcome={outcome} />
      {confirm !== undefined && (
        <KDialog
          open={asking}
          onOpenChange={setAsking}
          kind="warning"
          title={confirm.title}
          description={confirm.description}
          confirmLabel={confirm.confirmLabel}
          cancelLabel="Cancel"
          onConfirm={() => {
            setAsking(false)
            clientRuntime.runFork(run(started))
          }}
        />
      )}
    </div>
  )
}
