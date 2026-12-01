// The KSEI archive page's status and why, worded from what the server judged
// (server/ksei/archive-status.ts).
import { Effect } from "effect"

import { RunArchiveButton } from "@/components/admin/archive/last-run-card"
import { RowActionLabel } from "@/components/admin/archive/row-action"
import { StatusLine } from "@/components/admin/archive/status-line"
import { count, datedTime } from "@/lib/format"
import { runKseiNowFn } from "@/server/admin/ksei.functions"
import type {
  KseiArchiveStatus,
  KseiRunInProgress,
} from "@/server/ksei/archive-status"

import { monthName } from "./wall-marks"

const LIST = new Intl.ListFormat("en", { type: "conjunction" })

const RUN = {
  "archive-run": "an archive run",
  "deep-backfill": "a Deep backfill",
  "parse-run": "a parse run",
} as const satisfies Record<KseiRunInProgress, string>

type Waiting = KseiArchiveStatus["waiting"]

const inProgressLine = Effect.fnUntraced(function* ({ inProgress }: Waiting) {
  if (inProgress.length === 0) return []
  const listed = LIST.format(inProgress.map((run) => RUN[run]))
  return [
    `${listed.charAt(0).toUpperCase()}${listed.slice(1)} ${inProgress.length === 1 ? "is" : "are"} in progress.`,
  ]
})

// The stale and not parsed months, and what takes them. Nothing here is said
// of the schedule, which the page can't know of every stage.
const toParseLine = Effect.fnUntraced(function* ({
  inProgress,
  toParse,
}: Waiting) {
  const [only, ...more] = toParse
  if (only === undefined) return []
  const holdings =
    more.length === 0
      ? `${yield* monthName(only)}'s holdings`
      : `${yield* count(toParse.length, "month", "months")} of Securities holdings`
  const taker = inProgress.includes("parse-run")
    ? "The parse run in progress"
    : "Parse now"
  return [`${holdings} are stale or not parsed yet. ${taker} takes them.`]
})

const currentLine = Effect.fnUntraced(function* ({
  newest,
  due,
}: KseiArchiveStatus) {
  // Every held Securities holdings report is parsed, so a month with both
  // its reports is settled.
  if (newest === null)
    return ["No run needs attention. No month has both its reports yet."]
  return [
    `${yield* monthName(newest)} is held and parsed.`,
    ...(due === null
      ? []
      : [
          `${yield* monthName(due.month)}'s reports are due by ${yield* datedTime(due.deadline)}.`,
        ]),
  ]
})

const lineOf = Effect.fnUntraced(function* (status: KseiArchiveStatus) {
  const { state, attention, waiting } = status
  if (state === "current") return (yield* currentLine(status)).join(" ")
  const toLookAt =
    attention.length === 0
      ? []
      : [`${yield* count(attention.length, "thing", "things")} to look at.`]
  const runs = yield* inProgressLine(waiting)
  const rest =
    state === "nothing-archived"
      ? runs.length === 0
        ? ["Run now stores the reports KSEI lists."]
        : []
      : yield* toParseLine(waiting)
  return [...toLookAt, ...runs, ...rest].join(" ")
})

/** The KSEI archive's status and why: an empty archive's with Run now, the
 * page's one primary button. */
export function KseiStatusLine({ status }: { status: KseiArchiveStatus }) {
  const { state, waiting } = status
  return (
    <StatusLine
      state={state}
      action={
        state === "nothing-archived" && (
          <RunArchiveButton
            inProgress={waiting.inProgress.some((run) => run !== "parse-run")}
            start={runKseiNowFn}
          >
            <RowActionLabel label="Run now" job="Archive run" />
          </RunArchiveButton>
        )
      }
    >
      {Effect.runSync(lineOf(status))}
    </StatusLine>
  )
}
