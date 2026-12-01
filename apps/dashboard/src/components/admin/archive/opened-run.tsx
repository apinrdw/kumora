// An opened run of a day log, whose record loads when it opens: loading, its
// failure with a retry, gone, or what its archive shows of it.
import { isRedirect } from "@tanstack/react-router"
import { clientRuntime } from "@workspace/client"
import type { LoaderError } from "@workspace/server/loader"
import { cn } from "@workspace/ui/lib/utils"
import { Cause, Effect, Fiber } from "effect"
import { type ReactNode, useEffect, useRef, useState } from "react"

import { KButton } from "@/components/k"
import { kFocus } from "@/components/k/styles"
import { signInAgain } from "@/components/market-live/sign-in-again"
import type { DayLogRun } from "@/lib/day-log"

import { refreshFailed, useRefresh } from "./use-live-page"

interface State<Record> {
  // Kept while it loads again, and when that fails.
  readonly record: Record | undefined
  readonly gone: boolean
  // Why its last load failed.
  readonly failure: string | undefined
}

const FAILED = "Couldn't load the run."

// What a load makes of the state before it.
const loaded = <Record,>(load: Effect.Effect<Record, LoaderError>) => {
  const failed = (failure: string) =>
    Effect.succeed((before: State<Record>) => ({ ...before, failure }))
  return load.pipe(
    Effect.map((record) => (): State<Record> => ({
      record,
      gone: false,
      failure: undefined,
    })),
    Effect.catchTags({
      NotFound: () =>
        Effect.succeed((): State<Record> => ({
          record: undefined,
          gone: true,
          failure: undefined,
        })),
      // As the server words it: its runs are still being copied.
      Conflict: ({ message }) => failed(message),
    }),
    Effect.catchCause((cause) =>
      isRedirect(Cause.squash(cause))
        ? Effect.andThen(signInAgain, failed("Sign in again to see the run."))
        : Effect.andThen(
            Effect.logWarning("Run not loaded", cause),
            failed(FAILED)
          )
    )
  )
}

/**
 * The detail of `run` as `children` shows its record, which `load` reads when
 * this mounts and whenever the run's outcome changes, and refreshes while the
 * run is in progress or its last load failed. A failed refresh leaves what
 * shows. `load` is stable: a new one loads again.
 */
export function OpenedRun<Record>({
  run: { kind, id, name, outcome },
  load,
  children,
}: {
  run: Pick<DayLogRun, "kind" | "id" | "name" | "outcome">
  load: (
    run: Pick<DayLogRun, "kind" | "id">
  ) => Effect.Effect<Record, LoaderError>
  children: (record: Record) => ReactNode
}) {
  const [state, setState] = useState<State<Record>>({
    record: undefined,
    gone: false,
    failure: undefined,
  })
  const [pending, setPending] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const section = useRef<HTMLElement>(null)
  useEffect(() => {
    const fiber = clientRuntime.runFork(
      loaded(load({ kind, id })).pipe(
        Effect.map((next) => {
          setState(next)
          setPending(false)
        }),
        Effect.annotateLogs({ kind, id, outcome, attempt })
      )
    )
    return () => {
      clientRuntime.runFork(Fiber.interrupt(fiber))
    }
  }, [load, kind, id, outcome, attempt])
  const { record, gone, failure } = state
  const refreshed = (next: State<Record>) =>
    Effect.sync(() => {
      // From Try again, which goes.
      if (section.current?.contains(document.activeElement))
        section.current.focus()
      setState(next)
    })
  useRefresh(outcome === "running" || failure !== undefined, () =>
    load({ kind, id }).pipe(
      Effect.flatMap((next) =>
        refreshed({ record: next, gone: false, failure: undefined })
      ),
      Effect.catchTag("NotFound", () =>
        refreshed({ record: undefined, gone: true, failure: undefined })
      ),
      Effect.catchCause((cause) => refreshFailed("Run", cause))
    )
  )
  return (
    <section
      ref={section}
      // Takes focus from Try again, which goes once the run loads.
      tabIndex={-1}
      aria-label={`${name} ${id} detail`}
      className={cn(
        "bg-canvas/40 mt-1 mb-2 flex flex-col gap-3 rounded-sm border border-border px-4 py-3 text-[13px] leading-5 text-foreground",
        kFocus
      )}
    >
      {failure !== undefined && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p role="alert" className="text-down">
            {failure}
          </p>
          <KButton
            variant="secondary"
            size="sm"
            loading={pending}
            onClick={() => {
              section.current?.focus()
              setPending(true)
              setAttempt(attempt + 1)
            }}
          >
            Try again
          </KButton>
        </div>
      )}
      {gone && <p>This run is no longer recorded.</p>}
      {pending && record === undefined && failure === undefined && (
        <p role="status" className="text-secondary-text">
          Loading the run…
        </p>
      )}
      {record !== undefined && children(record)}
    </section>
  )
}
