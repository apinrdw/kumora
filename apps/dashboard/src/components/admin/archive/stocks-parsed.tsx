// How many stocks a parsed report holds, in an opened cell of the parse
// coverage. The page's own read leaves the count out, as it would go through
// every holder row, so the cell asks for its report's alone.
import { clientRuntime } from "@workspace/client"
import type { LoaderError } from "@workspace/server/loader"
import { cn } from "@workspace/ui/lib/utils"
import { Effect, Exit, Fiber } from "effect"
import { useEffect, useRef, useState } from "react"

import { KButton } from "@/components/k/button"
import { kFocus } from "@/components/k/styles"
import { orSignInAgain } from "@/components/sign-in-again"

/** Counts the stocks of the report parsed at a date. Stable: a new one counts
 * again. */
export type CountStocks = (date: string) => Effect.Effect<number, LoaderError>

function Counted({ date, count }: { date: string; count: CountStocks }) {
  // Undefined while it is counted.
  const [exit, setExit] = useState<Exit.Exit<number, LoaderError>>()
  const [attempt, setAttempt] = useState(0)
  const value = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const fiber = clientRuntime.runFork(
      orSignInAgain(count(date)).pipe(
        Effect.tapCause((cause) =>
          Effect.logWarning("Stocks not counted", cause)
        ),
        Effect.exit,
        Effect.map((next) => setExit(next)),
        Effect.annotateLogs({ date, attempt })
      )
    )
    return () => {
      clientRuntime.runFork(Fiber.interrupt(fiber))
    }
  }, [date, count, attempt])
  return (
    // Takes focus from Try again, which goes while it counts.
    <div ref={value} tabIndex={-1} className={cn("rounded-xs", kFocus)}>
      {exit === undefined ? (
        <span role="status" className="text-secondary-text">
          Counting…
        </span>
      ) : Exit.isSuccess(exit) ? (
        <span className="num">{exit.value}</span>
      ) : (
        <span className="flex flex-wrap items-center gap-2">
          <span role="alert" className="text-down">
            The stocks couldn&apos;t be counted.
          </span>
          <KButton
            variant="secondary"
            size="sm"
            onClick={() => {
              value.current?.focus()
              setExit(undefined)
              setAttempt(attempt + 1)
            }}
          >
            Try again
          </KButton>
        </span>
      )}
    </div>
  )
}

/**
 * The stocks of the report at `date`, counted when this mounts and again only
 * once a later parse replaces its holdings, never by a page's refresh alone.
 */
export function StocksParsed({
  date,
  parsedAt,
  count,
}: {
  date: string
  // When its parsed holdings were parsed, an ISO instant.
  parsedAt: string
  count: CountStocks
}) {
  return <Counted key={`${date} ${parsedAt}`} date={date} count={count} />
}
