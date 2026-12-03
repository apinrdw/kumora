import { Link } from "@tanstack/react-router"
import {
  clientRuntime,
  fetchDayStrip,
  type clientLayer,
} from "@workspace/client"
import type { RecordedDay, WibDate } from "@workspace/relay"
import { Effect, Fiber, type Layer } from "effect"
import { useEffect, useRef, useState } from "react"

import { Delta } from "@/components/k/delta"
import { dayLabel } from "@/lib/format"

import { signInAgain } from "./sign-in-again"

const NO_DAYS: ReadonlyArray<RecordedDay> = []

// A day grows to its two lines: a fixed height shorter than them scrolls
// the strip.
const ITEM =
  "flex min-h-10 shrink-0 flex-col justify-center rounded-md border border-border px-2.5 py-1 text-[12px] leading-4 hover:bg-muted aria-[current=page]:border-foreground aria-[current=page]:bg-muted"

// A day read from across a 5120 px screen, as Market Ocean's strip is.
const WIDE_ITEM = `${ITEM} min-[160rem]:min-h-14 min-[160rem]:px-3.5 min-[160rem]:text-base min-[160rem]:leading-6`

// Decision: the day strip reloads past day-index.ts's 17:01 WIB cache
// (apps/dashboard/docs/adr/0027-the-day-strip-reloads-after-the-market-shuts.md)
const SEAL_SETTLED = "1 minute"

const stripLoad = (
  fresh: boolean,
  setDays: (days: ReadonlyArray<RecordedDay>) => void
) =>
  fetchDayStrip(fresh).pipe(
    Effect.flatMap((strip) => Effect.sync(() => setDays(strip))),
    Effect.catchTag("SignInRequired", () => signInAgain),
    Effect.catchCause((cause) =>
      Effect.logWarning("Day strip not loaded", cause)
    )
  )

// Runs `effect` until the effect hook's cleanup.
const fork = (
  effect: Effect.Effect<void, never, Layer.Success<typeof clientLayer>>
) => {
  const fiber = clientRuntime.runFork(effect)
  return () => {
    clientRuntime.runFork(Fiber.interrupt(fiber))
  }
}

/**
 * The recorded days, newest first; none while they don't load. Loaded on
 * mount, and again when the live date `today` turns over, for the day that
 * sealed since. `closedDay` is the day the loader says the market shut on,
 * none while it's open: a minute after it turns to a day, the days load
 * again past the browser's copy. A page holds this outside whatever it
 * remounts by day mode, or the 17:00 switch to today's close would start a
 * fresh hook at the closed day and never reload (spec apinrdw/kumora#908).
 */
export function useRecordedDays(today: WibDate, closedDay?: WibDate) {
  // Each load names the live date it was asked on.
  const [held, setHeld] = useState({ today, days: NO_DAYS })
  useEffect(
    () => fork(stripLoad(false, (days) => setHeld({ today, days }))),
    [today]
  )
  const shutOn = useRef(closedDay)
  useEffect(() => {
    const sealed = closedDay !== undefined && closedDay !== shutOn.current
    shutOn.current = closedDay
    if (!sealed) return
    return fork(
      Effect.delay(
        stripLoad(true, (days) => setHeld((last) => ({ ...last, days }))),
        SEAL_SETTLED
      )
    )
  }, [closedDay])
  return held.days
}

// The day strip (spec apinrdw/kumora#138, "Closed market and recorded
// days"): Today · live, then each of `days` (`useRecordedDays`) with IHSG's
// change. `shown` is the URL's day; none means the live page. Each day links
// to the page it sits on, its other search params kept.
export function DayStrip({
  shown,
  days,
  wide = false,
}: {
  shown: WibDate | undefined
  days: ReadonlyArray<RecordedDay>
  // Larger days from 2560 px, for a strip read across a 5120 px screen.
  wide?: boolean
}) {
  const item = wide ? WIDE_ITEM : ITEM
  return (
    <nav aria-label="Trading days" className="overflow-x-auto">
      <ul className="flex gap-2">
        <li>
          <Link
            to="."
            search={(previous) => ({ ...previous, day: undefined })}
            aria-current={shown === undefined ? "page" : undefined}
            className={item}
          >
            <span className="font-semibold">Today · live</span>
          </Link>
        </li>
        {days.map(({ day, ihsg }) => (
          <li key={day}>
            <Link
              to="."
              search={(previous) => ({ ...previous, day })}
              aria-current={shown === day ? "page" : undefined}
              className={item}
            >
              <span className="font-semibold">
                {Effect.runSync(dayLabel(day))}
              </span>
              <span className="text-muted-foreground tabular-nums">
                {ihsg === undefined ? (
                  "—"
                ) : (
                  <>
                    IHSG <Delta value={ihsg.changePercent} />
                  </>
                )}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
