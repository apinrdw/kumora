// The Disclosures page's status and why, worded from what the server judged
// (server/disclosures/disclosure-status.ts), with Run now.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { RunStatus, StatusMark } from "@/components/admin/archive/archive-card"
import { RunArchiveButton } from "@/components/admin/archive/last-run-card"
import { QUIET } from "@/components/admin/archive/row-action"
import { disclosureDayName } from "@/lib/disclosure-days"
import { count, dateTime, duration } from "@/lib/format"
import { runDisclosuresNowFn } from "@/server/admin/disclosures.functions"
import {
  FIRST_DISCLOSURE_DAY,
  RECENT_DAYS,
} from "@/server/disclosures/disclosure-day"
import type {
  DisclosureAttention,
  DisclosureStatus,
} from "@/server/disclosures/disclosure-status"

const STATE = {
  "nothing-archived": {
    label: "Nothing archived",
    className: "text-muted-foreground",
  },
  "needs-attention": { label: "Needs attention", className: "text-warning" },
  waiting: { label: "Waiting", className: "text-info" },
  current: { label: "Current", className: "text-up" },
} as const satisfies Record<
  DisclosureStatus["state"],
  { label: string; className: string }
>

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

const unreadClause = Effect.fnUntraced(function* (since: string | null) {
  return since === null
    ? `no run has read IDX's lists in the last ${RECENT_DAYS} days`
    : `no run has read IDX's lists since ${yield* dateTime(since)}`
})

const stuckClauses = Effect.fnUntraced(function* (
  attention: ReadonlyArray<DisclosureAttention>
) {
  const stuck = attention.filter((each) => each._tag === "StuckDay")
  const attachments = stuck.reduce(
    (sum, day) => sum + (day.attachments?.total ?? 0),
    0
  )
  const unlisted = stuck.filter((day) => day.unlisted !== null).length
  return [
    ...(attachments === 0
      ? []
      : [
          yield* count(
            attachments,
            "attachment is stuck",
            "attachments are stuck"
          ),
        ]),
    ...(unlisted === 0
      ? []
      : [
          yield* count(
            unlisted,
            "older day can't be listed",
            "older days can't be listed"
          ),
        ]),
  ]
})

// A clause a kind of problem, in the order their items have.
const attentionClauses = Effect.fnUntraced(function* (
  attention: ReadonlyArray<DisclosureAttention>
) {
  const of = <Tag extends DisclosureAttention["_tag"]>(tag: Tag) =>
    attention.filter(
      (each): each is Extract<DisclosureAttention, { _tag: Tag }> =>
        each._tag === tag
    )
  const unavailable = of("Unavailable").length
  return [
    ...(yield* Effect.forEach(of("Unread"), ({ since }) =>
      unreadClause(since)
    )),
    ...of("RunFailed").map(() => "the last run failed"),
    ...(yield* stuckClauses(attention)),
    ...(unavailable === 0
      ? []
      : [
          yield* count(
            unavailable,
            "attachment became unavailable",
            "attachments became unavailable"
          ),
        ]),
    ...(yield* Effect.forEach(of("SkippedEntries"), ({ total }) =>
      Effect.map(
        count(total, "listing entry", "listing entries"),
        (entries) => `the last run skipped ${entries}`
      )
    )),
  ]
})

const waitingClauses = Effect.fnUntraced(function* ({
  waiting: { attachments, backfillLeft, failed },
}: DisclosureStatus) {
  return [
    attachments === 0
      ? `nothing waits in the last ${RECENT_DAYS} days`
      : `${yield* count(attachments, "attachment waits", "attachments wait")} in the last ${RECENT_DAYS} days`,
    ...(backfillLeft === 0
      ? []
      : [`the backfill has ${yield* count(backfillLeft, "day", "days")} left`]),
    ...(failed ? ["the last run failed"] : []),
  ]
})

const sentences = Effect.fnUntraced(function* (
  status: DisclosureStatus
): Effect.fn.Return<ReadonlyArray<string>> {
  const first = yield* disclosureDayName(FIRST_DISCLOSURE_DAY)
  const problems = yield* Effect.flatMap(
    attentionClauses(status.attention),
    sentenceOf
  )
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
          {last.budgetSpent ? (
            <StatusMark
              label="Partial, budget spent"
              className="text-neutral"
            />
          ) : (
            <RunStatus outcome={last.outcome} />
          )}
        </p>
      )}
      {schedule !== null && (
        <p>Next run {Effect.runSync(dateTime(schedule.nextRun))}</p>
      )}
    </div>
  )
}

// Whether the problem's item has a Run now of its own (needs-attention.tsx).
const hasRunNow = ({ _tag }: DisclosureAttention) =>
  _tag === "Unread" || _tag === "RunFailed" || _tag === "StuckDay"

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
  const { label, className } = STATE[state]
  const variant =
    state === "nothing-archived"
      ? "primary"
      : attention.some(hasRunNow)
        ? "ghost"
        : "secondary"
  return (
    <div className="flex flex-col justify-between gap-x-6 gap-y-3 sm:flex-row sm:items-start">
      <div className="flex min-w-0 flex-col gap-1">
        <p
          className={cn(
            "inline-flex items-center gap-2.5 text-xl leading-7 font-semibold",
            className
          )}
        >
          <span
            aria-hidden
            className="size-2.5 shrink-0 rounded-full bg-current"
          />
          {label}
        </p>
        <p className="num text-secondary-text max-w-[80ch] text-pretty">
          {Effect.runSync(lineOf(status))}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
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
    </div>
  )
}
