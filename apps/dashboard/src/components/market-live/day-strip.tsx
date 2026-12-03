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

const ITEM =
  "flex h-10 shrink-0 flex-col justify-center rounded-md border border-border px-2.5 py-1 text-[12px] leading-4 hover:bg-muted aria-[current=page]:border-foreground aria-[current=page]:bg-muted"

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

// The sealed days, for IHSG's last close; none while they don't load. A
// page open overnight loads them again when the live date turns over, for
// the day that sealed since.
export function useSealedDays(today: WibDate) {
  const [held, setHeld] = useState({ today, days: NO_DAYS })
  useEffect(
    () => fork(stripLoad(false, (days) => setHeld({ today, days }))),
    [today]
  )
  return held.days
}

// The day strip (spec apinrdw/kumora#138, "Closed market and recorded
// days"): Today · live, then each recorded day newest first with IHSG's
// change. `shown` is the URL's day; none means the live page. `closedDay` is
// the day the loader says the market shut on; none while it's open. Each day
// links to the page it sits on, its other search params kept.
export function DayStrip({
  shown,
  closedDay,
}: {
  shown: WibDate | undefined
  closedDay: WibDate | undefined
}) {
  const [days, setDays] = useState(NO_DAYS)
  useEffect(() => fork(stripLoad(false, setDays)), [])
  const shutOn = useRef(closedDay)
  useEffect(() => {
    const sealed = closedDay !== undefined && closedDay !== shutOn.current
    shutOn.current = closedDay
    if (!sealed) return
    return fork(Effect.delay(stripLoad(true, setDays), SEAL_SETTLED))
  }, [closedDay])
  return (
    <nav aria-label="Trading days" className="overflow-x-auto">
      <ul className="flex gap-2">
        <li>
          <Link
            to="."
            search={(previous) => ({ ...previous, day: undefined })}
            aria-current={shown === undefined ? "page" : undefined}
            className={ITEM}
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
              className={ITEM}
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
