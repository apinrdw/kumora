// The brokers of an Insider tab's row and of each of its transactions (spec
// apinrdw/kumora#1177, ticket #1179): a reported one plain, an inferred one
// with a `~`, or why none is named; a code opens Broker inventory around its
// days (ticket #1182).
import { Link } from "@tanstack/react-router"
import type { BrokerCode, WibDate } from "@workspace/relay"
import { TooltipTrigger } from "@ui-sdk/react/tooltip"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { createContext, type ReactElement, useContext } from "react"

import { kFocus } from "@/components/k/styles"
import { BrokerChip } from "@/components/stocks/holder-cells"
import {
  day,
  isRealDay,
  PLAIN_TRIGGER,
  type Tip,
} from "@/components/stocks/insider-cells"
import type { BuiltSpan } from "@/lib/broker-inventory"
import {
  type InferredSide,
  OpenTrades,
} from "@/components/stocks/insider-trades"
import { NONE } from "@/lib/format"
import { type BrokerDays, brokerInventorySearch } from "@/lib/stock-search"
import type { UnnamedReason } from "@/server/inferred-brokers/read"
import type { FiledRow } from "@/server/ownership-changes/stock-page"
import type { TransactionBroker } from "@/server/ownership-changes/transactions"

const REASONS = {
  several: {
    label: "Several possible",
    detail:
      "The running trades and KSEI's record don't point to one broker alone, so none is named.",
  },
  none: {
    label: "No match",
    detail: "No broker's running trades fit the ownership change.",
  },
  "no-data": {
    label: "No broker data",
    detail: "The broker codes of the running trades aren't held for this day.",
  },
  "not-matched": {
    label: "Not matched yet",
    detail:
      "The ownership change hasn't been matched with the running trades yet. A run each evening matches more.",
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

// Text or a chip with a tooltip. The trigger is a button, or `link`, whose
// props are its own.
function Explained({
  tip,
  text,
  muted = false,
  link,
  children,
}: {
  tip: Tip
  text: string
  muted?: boolean
  link?: ReactElement | undefined
  children: React.ReactNode
}) {
  return (
    <TooltipTrigger
      controller={tip}
      payload={text}
      {...(link && { render: link })}
      className={cn(
        PLAIN_TRIGGER,
        "text-left whitespace-normal",
        muted && "text-muted-foreground",
        link && LINK
      )}
    >
      {children}
    </TooltipTrigger>
  )
}

// The built days, which a code's link is cut to: a context, since a table's
// cell reads only its row.
export const BuiltDays = createContext<BuiltSpan>({
  earliest: null,
  newest: null,
})

// Blue as the tab's other links, and 24px high to the finger without making
// its line taller.
const LINK =
  "-my-[3px] inline-flex h-6 cursor-pointer items-center hover:underline [&>[data-chip]]:text-info"

// A broker's chip, with `explained` as its tooltip. A code is a link to the
// stock's Broker inventory with the broker plotted around `days`; a custodian,
// which has none, or a code whose days it can't show, is not.
function Broker({
  broker,
  days,
  inferred = false,
  explained,
  tip,
}: {
  broker: BrokerCode | "custodian"
  days: BrokerDays | undefined
  inferred?: boolean
  explained?: string
  tip: Tip
}) {
  const built = useContext(BuiltDays)
  const search =
    broker === "custodian" || days === undefined
      ? undefined
      : Effect.runSync(brokerInventorySearch(broker, days, built))
  const chip = <BrokerChip broker={broker} inferred={inferred} />
  const link = search && (
    <Link
      from="/stocks/$code"
      to="."
      search={search}
      aria-label={`${inferred ? "~" : ""}${broker} in Broker inventory, ${Effect.runSync(day(search.from))} to ${Effect.runSync(day(search.to))}`}
      className={cn("rounded-xs", kFocus, LINK)}
    >
      {chip}
    </Link>
  )
  if (explained === undefined) return link ?? chip
  return (
    <Explained tip={tip} text={explained} link={link}>
      {chip}
    </Explained>
  )
}

const BROKERS = "flex flex-wrap items-center gap-x-1 gap-y-1.5"

// The brokers KSEI's record names for `on`, a day as filed or the record's.
export function KseiBrokers({
  brokers,
  on,
  tip,
}: {
  brokers: ReadonlyArray<BrokerCode | "custodian">
  on: string
  tip: Tip
}) {
  const days = isRealDay(on) ? { first: on, last: on } : undefined
  return (
    <span className={BROKERS}>
      {brokers.map((broker) => (
        <Broker key={broker} broker={broker} days={days} tip={tip} />
      ))}
    </span>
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
      return <KseiBrokers brokers={broker.brokers} on={filed.day} tip={tip} />
    case "Inferred":
      return (
        <span className="flex flex-wrap items-center gap-x-1">
          <Broker
            broker={broker.broker}
            days={{ first: broker.matchedDay, last: broker.matchedDay }}
            inferred
            explained={Effect.runSync(
              inferredText(
                broker.matchedDay === filed.day
                  ? []
                  : [{ day: filed.day, matchedDay: broker.matchedDay }]
              )
            )}
            tip={tip}
          />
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
    <span className={BROKERS}>
      {brokers.map(({ broker, first, last, inferred }) => (
        <Broker
          key={broker}
          broker={broker}
          days={{ first, last }}
          {...(inferred && {
            inferred: true,
            explained: Effect.runSync(inferredText(inferred.otherDays)),
          })}
          tip={tip}
        />
      ))}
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
