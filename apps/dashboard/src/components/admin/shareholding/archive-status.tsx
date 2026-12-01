// The Shareholding archive page's status and why, worded from what the server
// judged (server/shareholding/archive-status.ts).
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { RunArchiveButton } from "@/components/admin/archive/last-run-card"
import { RowActionLabel } from "@/components/admin/archive/row-action"
import { count, dateTime } from "@/lib/format"
import type { ArchiveStatus } from "@/server/shareholding/archive-status"
import { KIND_LABEL, PARSED_UNIT } from "@/server/shareholding/kind"

import { JOB_START } from "./job-starts"

const STATE = {
  "nothing-archived": {
    label: "Nothing archived",
    className: "text-muted-foreground",
  },
  "needs-attention": { label: "Needs attention", className: "text-warning" },
  waiting: { label: "Waiting", className: "text-info" },
  current: { label: "Current", className: "text-up" },
} as const satisfies Record<
  ArchiveStatus["state"],
  { label: string; className: string }
>

const LIST = new Intl.ListFormat("en", { type: "conjunction" })

type Waiting = ArchiveStatus["waiting"]

const inProgressLine = Effect.fnUntraced(function* ({ inProgress }: Waiting) {
  const runs = inProgress.map((job) => {
    if (job === "archive") return "an archive run"
    if (job === "profile-snapshot") return "a profile snapshot run"
    return `a parse run of ${KIND_LABEL[job]}`
  })
  if (runs.length === 0) return []
  const listed = LIST.format(runs)
  return [
    `${listed.slice(0, 1).toUpperCase()}${listed.slice(1)} ${runs.length === 1 ? "is" : "are"} in progress.`,
  ]
})

// "2 days of Holders above 5% and 1 month of Holders above 1%"
const datesOf = Effect.fnUntraced(function* (toParse: Waiting["toParse"]) {
  return LIST.format(
    yield* Effect.forEach(toParse, ({ kind, dates }) =>
      Effect.map(
        count(dates, PARSED_UNIT[kind], `${PARSED_UNIT[kind]}s`),
        (counted) => `${counted} of ${KIND_LABEL[kind]}`
      )
    )
  )
})

// What will parse `kinds` kinds' dates with no run in progress, with its verb.
const takerOf = Effect.fnUntraced(function* (
  kinds: number,
  schedule: ArchiveStatus["schedule"]
) {
  if (schedule === null) return "Parse now takes"
  const at = yield* dateTime(schedule.nextParseRun)
  return kinds === 1
    ? `The scheduled parse run at ${at} takes`
    : `The scheduled parse runs at ${at} take`
})

const idleLine = Effect.fnUntraced(function* (
  idle: Waiting["toParse"],
  schedule: ArchiveStatus["schedule"]
) {
  const taker = yield* takerOf(idle.length, schedule)
  const [is, them] =
    idle.length === 1 && idle[0]?.dates === 1 ? ["is", "it"] : ["are", "them"]
  return `${yield* datesOf(idle)} ${is} stale or not parsed yet. ${taker} ${them}.`
})

// What takes the stale and not parsed dates: a kind's run in progress, or
// the schedule's next parse run, or Parse now where no schedule runs.
const toParseLines = Effect.fnUntraced(function* ({
  waiting: { inProgress, toParse },
  schedule,
}: ArchiveStatus) {
  const running = toParse.filter(({ kind }) => inProgress.includes(kind))
  const idle = toParse.filter(({ kind }) => !inProgress.includes(kind))
  return [
    ...(running.length === 0
      ? []
      : [
          `The ${running.length === 1 ? "parse run" : "parse runs"} in progress will take ${yield* datesOf(running)}.`,
        ]),
    ...(idle.length === 0 ? [] : [yield* idleLine(idle, schedule)]),
  ]
})

const sentences = Effect.fnUntraced(function* (
  status: ArchiveStatus
): Effect.fn.Return<ReadonlyArray<string>> {
  const { state, attention, waiting } = status
  const toLookAt =
    attention.length === 0
      ? []
      : [`${yield* count(attention.length, "thing", "things")} to look at.`]
  const runs = yield* inProgressLine(waiting)
  if (state === "nothing-archived")
    return [
      ...toLookAt,
      ...(runs.length === 0 ? ["Run now stores the reports IDX lists."] : runs),
    ]
  if (state === "current")
    // Nothing parses a report under Other.
    return [
      "Every held report of the four kinds is parsed, and no run needs attention.",
    ]
  return [...toLookAt, ...runs, ...(yield* toParseLines(status))]
})

const lineOf = Effect.fnUntraced(function* (status: ArchiveStatus) {
  return [
    ...(yield* sentences(status)),
    ...(status.schedule === null ? ["This stage runs no schedule."] : []),
  ].join(" ")
})

/** The archive's status and why: an empty archive's with Run now, the page's
 * one primary button. */
export function ArchiveStatusLine({ status }: { status: ArchiveStatus }) {
  const { state, waiting } = status
  const { label, className } = STATE[state]
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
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
      {state === "nothing-archived" && (
        <RunArchiveButton
          inProgress={waiting.inProgress.includes("archive")}
          start={JOB_START.archive}
          keepsFocus
        >
          <RowActionLabel label="Run now" job="Archive run" />
        </RunArchiveButton>
      )}
    </div>
  )
}
