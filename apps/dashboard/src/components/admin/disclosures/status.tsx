// The Disclosures page's status and why, worded from what the server judged
// (server/disclosures/disclosure-status.ts), with Run now.
import { Effect } from "effect"

import { RunArchiveButton } from "@/components/admin/archive/run-archive-button"
import { QUIET } from "@/components/admin/archive/row-action"
import { StatusLine } from "@/components/admin/archive/status-line"
import { disclosureDayName } from "@/lib/disclosure-days"
import { count, dateTime, duration, plain } from "@/lib/format"
import { runDisclosuresNowFn } from "@/server/admin/disclosures.functions"
import {
  FIRST_DISCLOSURE_DAY,
  RECENT_DAYS,
} from "@/server/disclosures/disclosure-day"
import type { DisclosureStatus } from "@/server/disclosures/disclosure-status"

import { attentionClauses, hasRunNow } from "./attention-items"
import { LoggedRunOutcome } from "./run-outcome"

const LIST = new Intl.ListFormat("en", { type: "conjunction" })

// "Nothing waits, and the last run failed." from its clauses; none without.
const sentenceOf = Effect.fnUntraced(function* (
  clauses: ReadonlyArray<string>
) {
  const listed = LIST.format(clauses)
  return clauses.length === 0
    ? []
    : [`${listed.slice(0, 1).toUpperCase()}${listed.slice(1)}.`]
})

const waitingClauses = Effect.fnUntraced(function* ({
  waiting: { attachments, backfillLeft, olderRules, failed },
}: DisclosureStatus) {
  return [
    attachments === 0
      ? `nothing waits in the last ${RECENT_DAYS} days`
      : `${yield* count(attachments, "attachment waits", "attachments wait")} in the last ${RECENT_DAYS} days`,
    ...(backfillLeft === 0
      ? []
      : [`the backfill has ${yield* count(backfillLeft, "day", "days")} left`]),
    ...(olderRules === 0
      ? []
      : [
          `${yield* plain(olderRules)} ${olderRules === 1 ? "disclosure is" : "disclosures are"} to be categorized again`,
        ]),
    ...(failed ? ["the last run failed"] : []),
  ]
})

const sentences = Effect.fnUntraced(function* (
  status: DisclosureStatus
): Effect.fn.Return<ReadonlyArray<string>> {
  const first = yield* disclosureDayName(FIRST_DISCLOSURE_DAY)
  const problems = yield* Effect.flatMap(attentionClauses(status), sentenceOf)
  switch (status.state) {
    case "nothing-archived":
      return [
        ...problems,
        `The first run stores the last ${RECENT_DAYS} days, then works back to ${first}.`,
      ]
    case "needs-attention":
      return problems
    case "waiting":
      return yield* Effect.flatMap(waitingClauses(status), sentenceOf)
    case "current":
      return [
        `Nothing waits in the last ${RECENT_DAYS} days, and every older day is complete back to ${first}.`,
      ]
  }
})

const lineOf = Effect.fnUntraced(function* (status: DisclosureStatus) {
  return [
    ...(yield* sentences(status)),
    ...(status.schedule === null ? ["This stage runs no schedule."] : []),
  ].join(" ")
})

// The run in progress, the last finished one, and the next.
function Runs({
  status: {
    runs: { running, last },
    schedule,
  },
  now,
}: {
  status: DisclosureStatus
  now: string
}) {
  return (
    <div className="num text-secondary-text flex flex-col text-[13px] leading-5 sm:items-end sm:text-right">
      {running !== null && (
        <p>
          Run in progress for{" "}
          {Effect.runSync(duration(Date.parse(now) - Date.parse(running)))}
        </p>
      )}
      {last === null ? (
        running === null && <p>No run yet</p>
      ) : (
        <p className="flex flex-wrap items-center gap-x-2">
          Last run {Effect.runSync(dateTime(last.startedAt))}{" "}
          <LoggedRunOutcome
            outcome={last.outcome}
            budgetSpent={last.budgetSpent}
          />
        </p>
      )}
      {schedule !== null && (
        <p>Next run {Effect.runSync(dateTime(schedule.nextRun))}</p>
      )}
    </div>
  )
}

/**
 * The Disclosure status and why, with Run now: an empty archive's the page's
 * one primary button, else outlined, or quiet while an item repeats it.
 */
export function DisclosureStatusLine({
  status,
  now,
}: {
  status: DisclosureStatus
  // When the page read it, for a running run's time so far.
  now: string
}) {
  const { state, attention, runs } = status
  const variant =
    state === "nothing-archived"
      ? "primary"
      : Effect.runSync(hasRunNow(attention))
        ? "ghost"
        : "secondary"
  return (
    <StatusLine
      state={state}
      action={
        <div className="flex shrink-0 flex-col items-start gap-2 sm:ml-auto sm:items-end">
          <RunArchiveButton
            inProgress={runs.running !== null}
            start={runDisclosuresNowFn}
            variant={variant}
            className={variant === "ghost" ? QUIET : undefined}
            keepsFocus
          >
            Run now
          </RunArchiveButton>
          <Runs status={status} now={now} />
        </div>
      }
    >
      {Effect.runSync(lineOf(status))}
    </StatusLine>
  )
}
