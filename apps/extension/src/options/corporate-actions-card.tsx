import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Effect, Option } from "effect"

import type { CorporateActionsRecord } from "../worker/corporate-actions.ts"
import {
  corporateActionsStore,
  isCorporateActionsChange,
} from "../worker/settings.ts"
import { wibDayAndClock } from "./stockbit-view.ts"
import { useStored } from "./use-stored.ts"

type Failure = NonNullable<CorporateActionsRecord["failure"]>

const failureText = (failure: Failure) => {
  switch (failure.reason) {
    case "no-tab":
      return "No Stockbit tab is open. It waits for one."
    case "signed-out":
      return "Stockbit signed out. It waits for a sign-in in the Stockbit tab."
    case "no-answer":
      return "The Stockbit tab didn't answer. It tries again in 5 minutes."
    case "status":
      return `Stockbit answered ${failure.status ?? "an error"}. It tries again in 5 minutes.`
  }
}

const wib = (epochMs: number) =>
  `${Effect.runSync(wibDayAndClock(epochMs))} WIB`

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
  return (
    <Card>
      <CardHeader>
        <CardTitle>Corporate actions</CardTitle>
        <CardDescription>
          Stockbit's splits, reverse splits and rights issues, fetched from the
          Stockbit tab once a day and sent to every target.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        <p>
          Last fetched:{" "}
          <output aria-label="Corporate actions last fetched">
            {record?.fetchedAt === undefined ? "Never" : wib(record.fetchedAt)}
          </output>
        </p>
        <p>
          Last try failed:{" "}
          <output aria-label="Corporate actions failure">
            {record?.failure === undefined
              ? "None"
              : `${wib(record.failure.at)}: ${failureText(record.failure)}`}
          </output>
        </p>
      </CardContent>
    </Card>
  )
}
