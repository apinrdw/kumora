// The brokers of an Insider tab's row and of each of its transactions (spec
// apinrdw/kumora#1177, ticket #1179): a reported one plain, an inferred one
// with a `~`, or why none is named.
import type { WibDate } from "@workspace/relay"
import { TooltipTrigger } from "@ui-sdk/react/tooltip"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { BrokerChip, ThroughChips } from "@/components/stocks/holder-cells"
import { day, PLAIN_TRIGGER, type Tip } from "@/components/stocks/insider-cells"
import {
  type InferredSide,
  OpenTrades,
} from "@/components/stocks/insider-trades"
import { NONE } from "@/lib/format"
import type { UnnamedReason } from "@/server/inferred-brokers/read"
import type { FiledRow } from "@/server/ownership-changes/stock-page"
import type { TransactionBroker } from "@/server/ownership-changes/transactions"

const REASONS = {
  several: {
    label: "Several possible",
    detail:
      "The running trades of more than one broker fit the filing, so none is named.",
  },
  none: {
    label: "No match",
    detail: "No broker's running trades fit the filing.",
  },
  "no-data": {
    label: "No broker data",
    detail: "The broker codes of the running trades aren't held for this day.",
  },
  "not-matched": {
    label: "Not matched yet",
    detail:
      "The filing hasn't been matched with the running trades yet. A run each evening matches more.",
  },
} as const satisfies Record<UnnamedReason, { label: string; detail: string }>

const INFERRED = "Matched from running trades. It can be wrong."

// The most filed days a tooltip lists.
const DAYS_LISTED = 5

// What an inferred broker's tooltip says, with each filed day of `otherDays`
// and the day it was matched on instead.
const inferredText = Effect.fnUntraced(function* (
  otherDays: ReadonlyArray<{ day: string; matchedDay: WibDate }>
) {
  const lines = yield* Effect.forEach(
    otherDays.slice(0, DAYS_LISTED),
    Effect.fnUntraced(function* (each) {
      return `Filed for ${yield* day(each.day)}, matched on ${yield* day(each.matchedDay)}, two trading days earlier.`
    })
  )
  const more = otherDays.length - lines.length
  return [
    INFERRED,
    ...lines,
    ...(more > 0 ? [`And ${more} more filed days.`] : []),
  ].join("\n")
})

const reasonLabels = (reasons: ReadonlyArray<UnnamedReason>) =>
  Effect.succeed(reasons.map((reason) => REASONS[reason].label).join(", "))

// Text or a chip with a tooltip. The trigger is a button only while its chip
// leads nowhere: TooltipTrigger's `render` makes it a link.
function Explained({
  tip,
  text,
  muted = false,
  children,
}: {
  tip: Tip
  text: string
  muted?: boolean
  children: React.ReactNode
}) {
  return (
    <TooltipTrigger
      controller={tip}
      payload={text}
      className={cn(
        PLAIN_TRIGGER,
        "text-left whitespace-normal",
        muted && "text-muted-foreground"
      )}
    >
      {children}
    </TooltipTrigger>
  )
}

function Reason({ reason, tip }: { reason: UnnamedReason; tip: Tip }) {
  const { label, detail } = REASONS[reason]
  return (
    <Explained tip={tip} text={detail} muted>
      {label}
    </Explained>
  )
}

// `filed` is the transaction's side of its day; none for one with neither.
export function TransactionBrokers({
  filed,
  broker,
  tip,
}: {
  filed: InferredSide["filed"] | undefined
  broker: TransactionBroker | undefined
  tip: Tip
}) {
  if (broker === undefined || filed === undefined) return NONE
  switch (broker._tag) {
    case "Reported":
      return <ThroughChips through={broker.brokers} transfer={undefined} />
    case "Inferred":
      return (
        <span className="flex flex-wrap items-center gap-x-1">
          <Explained
            tip={tip}
            text={Effect.runSync(
              inferredText(
                broker.matchedDay === filed.day
                  ? []
                  : [{ day: filed.day, matchedDay: broker.matchedDay }]
              )
            )}
          >
            <BrokerChip broker={broker.broker} inferred />
          </Explained>
          <OpenTrades side={{ ...broker, filed }} tip={tip} />
        </span>
      )
    case "Unnamed":
      return <Reason reason={broker.reason} tip={tip} />
  }
}

// A filed row's brokers, then how many of its trade days have one where some
// have none; where no day has, the reason they share, or "None named".
export function FiledRowBrokers({
  brokers: { brokers, days, named, reasons },
  tip,
}: {
  brokers: FiledRow["brokers"]
  tip: Tip
}) {
  const [reason, ...others] = reasons
  if (brokers.length === 0) {
    if (reason === undefined)
      return <span className="text-muted-foreground">{NONE}</span>
    if (others.length === 0) return <Reason reason={reason} tip={tip} />
    return (
      <Explained
        tip={tip}
        text={`The days differ in why: ${Effect.runSync(reasonLabels(reasons))}. Open the row to see each.`}
        muted
      >
        None named
      </Explained>
    )
  }
  return (
    <span className="flex flex-wrap items-center gap-1">
      {brokers.map(({ broker, inferred }) =>
        inferred === undefined ? (
          <BrokerChip key={broker} broker={broker} />
        ) : (
          <Explained
            key={broker}
            tip={tip}
            text={Effect.runSync(inferredText(inferred.otherDays))}
          >
            <BrokerChip broker={broker} inferred />
          </Explained>
        )
      )}
      {named < days && (
        <Explained
          tip={tip}
          text={`No broker is named for the rest: ${Effect.runSync(reasonLabels(reasons))}. A day with both buys and sells counts as two.`}
          muted
        >
          <span className="num text-[12px] whitespace-nowrap">
            {named} of {days} days
          </span>
        </Explained>
      )}
    </span>
  )
}
