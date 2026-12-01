// The Shareholding archive page's status and why, worded from what the server
// judged (server/shareholding/archive-status.ts).
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { RunArchiveButton } from "@/components/admin/archive/last-run-card"
import { RowActionLabel } from "@/components/admin/archive/row-action"
import { count } from "@/lib/format"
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
  const runs = inProgress.map((job) =>
    job === "archive" ? "an archive run" : `a parse run of ${KIND_LABEL[job]}`
  )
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

// What takes the stale and not parsed dates: a kind's run in progress, or
// its Parse now. Nothing here is said of the schedule, which the page can't
// know of every stage.
const toParseLines = Effect.fnUntraced(function* ({
  inProgress,
  toParse,
}: Waiting) {
  const running = toParse.filter(({ kind }) => inProgress.includes(kind))
  const idle = toParse.filter(({ kind }) => !inProgress.includes(kind))
  const one = idle.length === 1 && idle[0]?.dates === 1
  return [
    ...(running.length === 0
      ? []
      : [
          `The ${running.length === 1 ? "parse run" : "parse runs"} in progress will take ${yield* datesOf(running)}.`,
        ]),
    ...(idle.length === 0
      ? []
      : [
          `${yield* datesOf(idle)} ${one ? "is" : "are"} stale or not parsed yet. Parse now takes ${one ? "it" : "them"}.`,
        ]),
  ]
})

const lineOf = Effect.fnUntraced(function* ({
  state,
  attention,
  waiting,
}: ArchiveStatus) {
  const toLookAt =
    attention.length === 0
      ? []
      : [`${yield* count(attention.length, "thing", "things")} to look at.`]
  const runs = yield* inProgressLine(waiting)
  if (state === "nothing-archived")
    return [
      ...toLookAt,
      ...(runs.length === 0 ? ["Run now stores the reports IDX lists."] : runs),
    ].join(" ")
  if (state === "current")
    return "Every held report is parsed, and no run needs attention."
  return [...toLookAt, ...runs, ...(yield* toParseLines(waiting))].join(" ")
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
        >
          <RowActionLabel label="Run now" job="Archive run" />
        </RunArchiveButton>
      )}
    </div>
  )
}
