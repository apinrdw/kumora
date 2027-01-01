// The Control bar that leads Investor Harbor's side panel around a stock
// (spec apinrdw/kumora#1053, "Control bar"): one bar of its listed shares,
// then its largest holder, who that holder is held for, and the close its
// values are at.
import type { WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { percentOf } from "@/components/holder-cells"
import { CLOSES_NOT_READ, uncountedText } from "@/lib/close-texts"
import { count, idr, listed, rupiah } from "@/lib/format"
import {
  ALL_SHARES,
  type Coverage,
  type FocusView,
  LEFT_NAME,
} from "@/lib/investor-harbor"
import { type Band, BAND_TITLE } from "@/lib/investor-harbor-graph"
import {
  type ControlBar as Bar,
  type ControlSegment,
  controlBarOf,
  segmentHundredths,
} from "@/lib/investor-harbor-control"
import { dayDateLabel } from "@/lib/stock-page-display"

import { ORIGIN_COLOR } from "./map-scene"
import { reportSource } from "./report-line"

// A segment narrower than this keeps its figure for a screen reader and the
// tooltip alone.
const LABELLED = 900

const nameOf = (segment: ControlSegment) =>
  segment.kind === "holder"
    ? Effect.succeed(segment.holder.name)
    : segment.kind === "left"
      ? Effect.succeed(LEFT_NAME[segment.from])
      : segment.kind === "rest"
        ? Effect.map(
            count(segment.holders, "holder", "holders"),
            (holders) => `Rest of the ${BAND_TITLE["1%"]} band, ${holders}`
          )
        : Effect.map(
            count(segment.holders, "more holder", "more holders"),
            (holders) => `${holders} at 5% or more`
          )

const fillOf = (segment: ControlSegment) =>
  Effect.succeed(
    segment.kind === "holder"
      ? ORIGIN_COLOR[segment.holder.origin ?? "unknown"]
      : segment.kind === "left"
        ? "var(--bg-elevated)"
        : "color-mix(in srgb, var(--text-secondary) 35%, transparent)"
  )

function Segment({ segment }: { segment: ControlSegment }) {
  const hundredths = Effect.runSync(segmentHundredths(segment))
  const name = Effect.runSync(nameOf(segment))
  const figure = Effect.runSync(percentOf(hundredths))
  return (
    <li
      title={`${name} ${figure}`}
      className={cn(
        // Sized by its share alone: a padding here would widen a small one.
        "flex min-w-0 items-center overflow-hidden",
        segment.kind === "rest" &&
          "shadow-[inset_0_0_0_1px_var(--text-secondary)]"
      )}
      style={{
        flex: `${hundredths} 0 0`,
        background: Effect.runSync(fillOf(segment)),
      }}
    >
      <span className="sr-only">{`${name} `}</span>
      <span
        className={cn(
          "num ml-1.5 rounded-xs bg-background/80 px-1 text-[12px] leading-5 font-semibold",
          hundredths < LABELLED && "sr-only"
        )}
      >
        {figure}
      </span>
    </li>
  )
}

// That the bands' stakes sum past all listed shares.
export const overText = (heldHundredths: number) =>
  Effect.map(
    percentOf(heldHundredths),
    (sum) =>
      `Its reports' stakes sum to ${sum}, past its listed shares, as their periods overlap`
  )

// Whom the bands' stakes are of, by whom they cover.
const HELD_NAME = {
  "1%": "≥1% holders",
  "5%": "Above-5% holders",
} as const

// The figures beside the heading: what the bands hold, then what they leave
// or that they sum past 100%.
const asideOf = (coverage: Coverage) =>
  Effect.gen(function* () {
    const held = `${HELD_NAME[coverage.from]} ${yield* percentOf(coverage.heldHundredths)}`
    return coverage.kind === "over"
      ? `${held} · past 100%`
      : `${held} · ${LEFT_NAME[coverage.from]} ${yield* percentOf(coverage.leftHundredths)}`
  })

// The axis under the track: its start, middle and end.
const axisOf = (trackHundredths: number) =>
  Effect.gen(function* () {
    if (trackHundredths === ALL_SHARES)
      return ["0%", "50%", "100% of listed shares"] as const
    return [
      "0%",
      yield* percentOf(trackHundredths / 2),
      `${yield* percentOf(trackHundredths)}, the stakes' sum`,
    ] as const
  })

// Who the largest holder is held for, by the register report.
const ownerLine = (
  { owners, ownsItself }: Bar,
  focus: FocusView,
  day: WibDate | undefined
) =>
  Effect.gen(function* () {
    const report = focus.owners
    if (report === undefined)
      return day === undefined
        ? "No register report names its ultimate beneficial owner."
        : `No register report by ${yield* dayDateLabel(day)} names its ultimate beneficial owner.`
    const of = yield* reportSource(report)
    if (owners.length === 0)
      return ownsItself
        ? `${of}, names it its own ultimate beneficial owner.`
        : `${of}, names no ultimate beneficial owner through it.`
    const names = yield* listed(owners.map(({ name }) => name))
    return (
      <>
        Held for <strong>{names}</strong>
        {`, its ultimate beneficial ${owners.length === 1 ? "owner" : "owners"} by ${of}.`}
        {ownsItself && " It names it its own too."}
      </>
    )
  })

// The largest holder, its stake and its value.
const largestLine = ({ largest }: Bar) =>
  Effect.gen(function* () {
    const stake = yield* percentOf(largest.percentageHundredths)
    return (
      <>
        Largest holder <strong>{largest.name}</strong> {stake}
        {largest.value === undefined ? (
          "."
        ) : (
          <>
            , worth <strong>{yield* rupiah(largest.value)}</strong>.
          </>
        )}
      </>
    )
  })

// The close the values are at, then what a split of the stock does to them in
// both bands, or in the 1% band alone once the day's list has the new shares:
// none while it is held, else the shares from before it.
// Decision: a stake is valued at the as-of day's close, and no other
// (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
const closeLine = (
  focus: FocusView & { readonly kind: "stock" },
  day: WibDate
) =>
  Effect.gen(function* () {
    const on = yield* dayDateLabel(day)
    const { closes, prices, uncounted } = focus.stocks
    if (closes === "not read") return CLOSES_NOT_READ
    const close = closes.get(focus.code)
    if (close === undefined) return `No close on ${on}, so no values.`
    const heldIn = (band: Band) => prices[band].get(focus.code) === "split held"
    if (heldIn("5%"))
      return `No values: a split or bonus issue of ${focus.code} is held, not yet applied, so the close of ${on} doesn't fit the shares listed.`
    const lines = [`Values at the close of ${on}, ${yield* idr(close)}.`]
    const daily = uncounted["5%"].get(focus.code)
    if (daily !== undefined) lines.push(yield* uncountedText(daily))
    const monthly = uncounted["1%"].get(focus.code)
    if (monthly !== undefined && monthly !== daily)
      lines.push(
        `In the ${BAND_TITLE["1%"]} band, ${yield* uncountedText(monthly)}`
      )
    if (heldIn("1%"))
      lines.push(
        `None in the ${BAND_TITLE["1%"]} band: a split or bonus issue of ${focus.code} is held, not yet applied.`
      )
    return lines.join(" ")
  })

export function ControlBar({
  focus,
  day,
}: {
  focus: FocusView & { readonly kind: "stock" }
  day: WibDate | undefined
}) {
  const bar = Effect.runSync(controlBarOf(focus))
  if (bar === undefined) return null
  const [start, middle, end] = Effect.runSync(axisOf(bar.trackHundredths))
  return (
    <section aria-labelledby="control-bar" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id="control-bar" className="text-[15px] font-semibold">
          Control bar
        </h3>
        <span className="num text-[12px] text-muted-foreground">
          {Effect.runSync(asideOf(bar.coverage))}
        </span>
      </div>
      <ul
        aria-label="Segments"
        className="flex h-7 gap-0.5 overflow-hidden rounded-sm"
      >
        {bar.segments.map((segment) => (
          <Segment
            key={
              segment.kind === "holder" ? segment.holder.holder : segment.kind
            }
            segment={segment}
          />
        ))}
      </ul>
      <div
        aria-hidden
        className="num grid grid-cols-3 text-[11px] text-muted-foreground"
      >
        <span>{start}</span>
        <span className="text-center">{middle}</span>
        <span className="text-right">{end}</span>
      </div>
      <p className="text-[13px] leading-5">
        {Effect.runSync(largestLine(bar))}{" "}
        {Effect.runSync(ownerLine(bar, focus, day))}
      </p>
      {day !== undefined && (
        <p className="text-[12px] text-muted-foreground">
          {Effect.runSync(closeLine(focus, day))}
        </p>
      )}
      {bar.coverage.kind === "over" && (
        <p className="text-[12px] text-muted-foreground">
          {`${Effect.runSync(overText(bar.coverage.heldHundredths))}: the bar is drawn to that sum.`}
        </p>
      )}
    </section>
  )
}
