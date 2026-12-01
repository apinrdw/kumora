// The recent days as the Disclosures page's ledger shows them: each day's
// counts and its runs by slot of the schedule (spec apinrdw/kumora#854,
// "Days").
import { type WibDate, wibDateAt, wibDayStart } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { type CoverageDay, disclosureDayName } from "@/lib/disclosure-days"
import { count, dayLabel, plain } from "@/lib/format"
import type { DisclosureCoverage } from "@/server/disclosures/coverage"
import type { RecentDayCounts } from "@/server/disclosures/recent-days"
import type { DisclosureRunSummary } from "@/server/disclosures/run-result"
import { DISCLOSURE_EVERY_MS } from "@/server/disclosures/schedule"

/** The slots of a WIB day. */
export const DAY_SLOTS = (24 * 60 * 60 * 1000) / DISCLOSURE_EVERY_MS

// The runs of one slot, the first slot starting at midnight WIB.
export interface RunSlot {
  readonly slot: number
  // Attachments they stored, and those of them its failed runs stored: null
  // when none failed.
  readonly stored: number
  readonly failedStored: number | null
}

export interface RecentDay {
  readonly date: WibDate
  readonly state: CoverageDay["state"]
  // Today, or Mon, Nov 30.
  readonly name: string
  // Null while no run has listed the day and the archive holds none of it.
  readonly counts: {
    readonly disclosures: number
    readonly stored: number
    readonly waiting: number
    // Those of them that are stuck.
    readonly stuck: number
  } | null
  // The slots a run started in, oldest first.
  readonly slots: ReadonlyArray<RunSlot>
  // `64 runs stored 118 attachments, 2 failed`, or `No runs`.
  readonly runs: string
  // The whole row: the bars' text alternative too.
  readonly label: string
}

const figure = Effect.fnUntraced(function* (
  n: number,
  one: string,
  many: string
) {
  return `${yield* plain(n)} ${n === 1 ? one : many}`
})

const slotsOf = Effect.fnUntraced(function* (
  day: WibDate,
  runs: ReadonlyArray<DisclosureRunSummary>
) {
  const start = DateTime.toEpochMillis(yield* wibDayStart(day))
  const slots = new Map<number, RunSlot>()
  for (const { startedAt, outcome, attachmentsStored } of runs) {
    const slot = Math.floor(
      (Date.parse(startedAt) - start) / DISCLOSURE_EVERY_MS
    )
    const held = slots.get(slot)
    const failedStored = held?.failedStored ?? null
    slots.set(slot, {
      slot,
      stored: (held?.stored ?? 0) + attachmentsStored,
      failedStored:
        outcome === "failed"
          ? (failedStored ?? 0) + attachmentsStored
          : failedStored,
    })
  }
  return [...slots.values()].sort((a, b) => a.slot - b.slot)
})

const runsText = Effect.fnUntraced(function* (
  runs: ReadonlyArray<DisclosureRunSummary>
) {
  if (runs.length === 0) return "No runs"
  const stored = runs.reduce((sum, run) => sum + run.attachmentsStored, 0)
  const ended = (outcome: DisclosureRunSummary["outcome"]) =>
    runs.filter((run) => run.outcome === outcome).length
  const failed = ended("failed")
  const running = ended("running")
  return [
    `${yield* count(runs.length, "run", "runs")} stored ${
      stored === 0
        ? "no attachment"
        : yield* figure(stored, "attachment", "attachments")
    }`,
    ...(failed === 0 ? [] : [`${failed} failed`]),
    ...(running === 0 ? [] : [`${running} running`]),
  ].join(", ")
})

const countsOf = (
  { state, waiting, stuckAttachments }: CoverageDay,
  held: RecentDayCounts | undefined
): Effect.Effect<RecentDay["counts"]> =>
  Effect.succeed(
    held === undefined && state === "not-listed"
      ? null
      : {
          disclosures: held?.disclosures ?? 0,
          stored: held?.stored ?? 0,
          waiting,
          stuck: stuckAttachments,
        }
  )

// What a row says of its day: `Recent, 120 disclosures, 240 attachments
// stored, 3 waiting`.
const countsText = Effect.fnUntraced(function* (
  state: string,
  counts: RecentDay["counts"]
) {
  if (counts === null) return state
  const { disclosures, stored, waiting, stuck } = counts
  return [
    state,
    yield* figure(disclosures, "disclosure", "disclosures"),
    `${yield* figure(stored, "attachment", "attachments")} stored`,
    waiting === 0 ? "none waiting" : `${yield* plain(waiting)} waiting`,
    ...(stuck === 0 ? [] : [`${yield* plain(stuck)} stuck`]),
  ].join(", ")
})

/**
 * Each recent day of the coverage, newest first, with what the archive holds
 * of it (`held`) and the runs that started on it. `stateLabel` names a
 * day's state.
 */
export const recentDayRows = Effect.fnUntraced(function* (
  { months, recentFrom }: DisclosureCoverage,
  held: ReadonlyArray<RecentDayCounts>,
  runs: ReadonlyArray<DisclosureRunSummary>,
  stateLabel: (state: CoverageDay["state"]) => string
) {
  const days = months
    .flatMap((month) => month.days)
    .filter((day) => day !== null)
    .filter(({ date }) => date >= recentFrom)
    .reverse()
  const runsOn = new Map<WibDate, Array<DisclosureRunSummary>>()
  for (const run of runs) {
    const date = yield* wibDateAt(DateTime.makeUnsafe(run.startedAt))
    const ofDay = runsOn.get(date)
    if (ofDay === undefined) runsOn.set(date, [run])
    else ofDay.push(run)
  }
  return yield* Effect.forEach(
    days,
    Effect.fnUntraced(function* (day, index) {
      const { date, state } = day
      const ofDay = runsOn.get(date) ?? []
      const name = index === 0 ? "Today" : yield* dayLabel(date)
      const counts = yield* countsOf(
        day,
        held.find((each) => each.date === date)
      )
      const text = yield* runsText(ofDay)
      return {
        date,
        state,
        name,
        counts,
        slots: yield* slotsOf(date, ofDay),
        runs: text,
        label: `${name}, ${yield* disclosureDayName(date)}: ${yield* countsText(
          stateLabel(state),
          counts
        )}. ${text}`,
      } satisfies RecentDay
    })
  )
})
