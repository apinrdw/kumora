import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { DateTime, Duration, Effect, Option } from "effect"
import { useState } from "react"

import { wibDateAt } from "@workspace/relay"

import {
  BACKFILL_AGAIN,
  BACKFILL_FIRST_YEAR,
  CORPORATE_ACTION_RETRY,
  backfillLists,
  backfillPending,
  type CorporateActionsBackfill,
  type CorporateActionsRecord,
} from "../worker/corporate-actions.ts"
import {
  corporateActionsBackfillStore,
  corporateActionsStore,
  isCorporateActionsBackfillChange,
  isCorporateActionsChange,
} from "../worker/settings.ts"
import { wibDayAndClock } from "./stockbit-view.ts"
import { useStored } from "./use-stored.ts"

type Failure = NonNullable<CorporateActionsRecord["failure"]>

const RETRIES = `It tries again in ${Duration.toMinutes(CORPORATE_ACTION_RETRY)} minutes.`

const wib = (epochMs: number) =>
  Effect.map(wibDayAndClock(epochMs), (clock) => `${clock} WIB`)

const failureText = (failure: Failure) =>
  Effect.gen(function* () {
    const why = {
      "no-tab": "No Stockbit tab is open. It waits for one.",
      "signed-out":
        "Stockbit signed out. It waits for a sign-in in the Stockbit tab.",
      "no-answer": `The Stockbit tab didn't answer. ${RETRIES}`,
      status: `Stockbit answered ${failure.status ?? "an error"}. ${RETRIES}`,
    } satisfies Record<Failure["reason"], string>
    return `${yield* wib(failure.at)}: ${why[failure.reason]}`
  })

// How many of the backfill's lists are kept since it last started over,
// through the WIB year at `now`, and when it last kept them all.
const backfillText = Effect.fnUntraced(function* (
  backfill: CorporateActionsBackfill | undefined,
  now: number
) {
  if (backfill === undefined) return "Not started"
  const today = yield* wibDateAt(DateTime.makeUnsafe(now))
  const total = (yield* backfillLists(today)).length
  const kept = total - (yield* backfillPending(backfill, today)).length
  const progress = `${kept} of ${total} lists kept (${BACKFILL_FIRST_YEAR}–${today.slice(0, 4)})`
  if (backfill.completedAt === undefined) return progress
  const done = yield* wib(backfill.completedAt)
  return kept === total
    ? `Done ${done}: ${progress}`
    : `${progress}, last done ${done}`
})

// When the relay last kept every list of Stockbit's corporate actions, and
// why its last try failed, until a day's lists are all kept.
export function CorporateActionsCard() {
  const record = Option.getOrUndefined(
    useStored(
      corporateActionsStore.load,
      isCorporateActionsChange,
      Option.none()
    )
  )
  const backfill = Option.getOrUndefined(
    useStored(
      corporateActionsBackfillStore.load,
      isCorporateActionsBackfillChange,
      Option.none()
    )
  )
  // The clock as the card opened: only its WIB year is read.
  const [now] = useState(Date.now)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Corporate actions</CardTitle>
        <CardDescription>
          Stockbit's splits, reverse splits and rights issues, fetched from the
          Stockbit tab once a day and sent to every target. Every year back to
          the first day broker totals can be built for is backfilled while
          Production is connected, and again every{" "}
          {Duration.toDays(BACKFILL_AGAIN)} days, so a reply lost on its way
          arrives with the next.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        <p>
          Last fetched:{" "}
          <output aria-label="Corporate actions last fetched">
            {record?.fetchedAt === undefined
              ? "Never"
              : Effect.runSync(wib(record.fetchedAt))}
          </output>
        </p>
        <p>
          Last try failed:{" "}
          <output aria-label="Corporate actions failure">
            {record?.failure === undefined
              ? "None"
              : Effect.runSync(failureText(record.failure))}
          </output>
        </p>
        <p>
          Corporate-action backfill:{" "}
          <output aria-label="Corporate actions backfill">
            {Effect.runSync(backfillText(backfill, now))}
          </output>
        </p>
      </CardContent>
    </Card>
  )
}
