// The KSEI archive's problems, worded: an item per KseiAttention
// (server/ksei/archive-status.ts).
import { Effect } from "effect"
import { type ReactNode, useState } from "react"

import {
  AttentionError,
  AttentionItem,
  AttentionList,
  AttentionRows,
} from "@/components/admin/archive/attention"
import { NoteItem } from "@/components/admin/archive/notes"
import { count, dateTime, datedTime } from "@/lib/format"
import type { RunId } from "@/server/archive/run"
import type { KseiAttention } from "@/server/ksei/archive-status"
import { KIND_LABEL } from "@/server/ksei/kind"
import type { KseiLoggedRun } from "@/server/ksei/logged-runs"
import type { DeepFinds, KseiRunResult } from "@/server/ksei/run-result"

import type { ScheduledKseiRun } from "@/server/ksei/schedule"

import { DeepBackfillAction, ParseNowAction, RunNowAction } from "./job-actions"
import { monthName } from "./wall-marks"

type Of<Tag extends KseiAttention["_tag"]> = Extract<
  KseiAttention,
  { readonly _tag: Tag }
>

const NO_ERROR = "No error was recorded."

// One thing that went wrong in a run: how many of it, what follows, and each.
function Cause({
  says,
  follows,
  children,
}: {
  says: string
  follows: string
  children: ReactNode
}) {
  return (
    <div className="mt-2">
      <p className="num text-[13px] leading-5">
        {says}. <span className="text-secondary-text">{follows}</span>
      </p>
      {children}
    </div>
  )
}

function ListingsNotRead({
  failures,
}: {
  failures: KseiRunResult["listingFailures"]
}) {
  if (failures.length === 0) return null
  const one = failures.length === 1
  return (
    <Cause
      says={Effect.runSync(
        count(
          failures.length,
          "listing could not be read",
          "listings could not be read"
        )
      )}
      follows={`The run skipped ${one ? "its" : "their"} reports; the next run reads ${one ? "it" : "them"} again.`}
    >
      <AttentionRows label="Listings not read" rows={failures}>
        {({ kind, message }) => (
          <NoteItem key={kind}>
            <b className="font-semibold">{KIND_LABEL[kind]}:</b>{" "}
            <span className="font-data text-xs">{message}</span>
          </NoteItem>
        )}
      </AttentionRows>
    </Cause>
  )
}

function NotStored({
  filenames,
  deep,
}: {
  filenames: ReadonlyArray<string>
  deep: boolean
}) {
  if (filenames.length === 0) return null
  return (
    <Cause
      says={Effect.runSync(
        count(
          filenames.length,
          "report could not be stored",
          "reports could not be stored"
        )
      )}
      follows={
        deep
          ? "The next archive run retries what KSEI lists; a Deep backfill looks for the rest again."
          : `The next run retries ${filenames.length === 1 ? "it" : "them"}.`
      }
    >
      <AttentionRows label="Not stored" rows={filenames} data>
        {(filename) => <NoteItem key={filename}>{filename}</NoteItem>}
      </AttentionRows>
    </Cause>
  )
}

function ProbesFailed({ failures }: { failures: DeepFinds["probeFailures"] }) {
  if (failures.length === 0) return null
  return (
    <Cause
      says={Effect.runSync(
        count(failures.length, "probe failed", "probes failed")
      )}
      follows={`${failures.length === 1 ? "Its" : "Their"} months weren't looked for; the next Deep backfill probes them again.`}
    >
      <AttentionRows label="Probes failed" rows={failures}>
        {({ kind, year, message }) => (
          <NoteItem key={`${kind}-${year}`}>
            <b className="font-semibold">
              {KIND_LABEL[kind]} {year}:
            </b>{" "}
            <span className="font-data text-xs">{message}</span>
          </NoteItem>
        )}
      </AttentionRows>
    </Cause>
  )
}

const ARCHIVE_JOB = {
  run: {
    name: "Archive run",
    the: "The archive run",
    failed: " The next run will try again.",
    Action: RunNowAction,
  },
  deep: {
    name: "Deep backfill",
    the: "The Deep backfill",
    failed:
      " Only another Deep backfill looks for the months KSEI no longer lists.",
    Action: DeepBackfillAction,
  },
} as const

function ArchiveRunItem({ run, rerunning }: Of<"ArchiveRun">) {
  const { outcome, startedAt, trigger, error } = run
  const deep = trigger === "deep"
  const job = deep ? ARCHIVE_JOB.deep : ARCHIVE_JOB.run
  const failed = outcome === "failed"
  return (
    <AttentionItem
      failed={failed}
      title={`${job.the} ${failed ? "failed" : "was partial"}`}
      meta={`${job.name}, ${Effect.runSync(dateTime(startedAt))}.${failed ? job.failed : ""}`}
      action={<job.Action inProgress={rerunning} outlined />}
    >
      {failed && <AttentionError>{error ?? NO_ERROR}</AttentionError>}
      <ListingsNotRead failures={run.listingFailures} />
      <NotStored filenames={run.notStored} deep={deep} />
      <ProbesFailed failures={run.deep?.probeFailures ?? []} />
    </AttentionItem>
  )
}

function ParseRunItem({ run, rerunning }: Of<"ParseRun">) {
  const { outcome, startedAt, parseFailures, error } = run
  const failed = outcome === "failed"
  return (
    <AttentionItem
      failed={failed}
      title={`The parse run ${failed ? "failed" : "was partial"}`}
      meta={`Parse run, ${Effect.runSync(dateTime(startedAt))}.${failed ? " The next run will try again." : ""}`}
      action={<ParseNowAction inProgress={rerunning} outlined />}
    >
      {failed && <AttentionError>{error ?? NO_ERROR}</AttentionError>}
      {parseFailures.length > 0 && (
        <Cause
          says={Effect.runSync(
            count(
              parseFailures.length,
              "month could not be parsed",
              "months could not be parsed"
            )
          )}
          follows={`${parseFailures.length === 1 ? "It keeps any" : "They keep any"} earlier parsed holdings; the next run tries again.`}
        >
          <AttentionRows label="Parse failures" rows={parseFailures} data>
            {({ date, message }) => (
              <NoteItem key={date}>
                <b className="font-semibold">{date}:</b> {message}
              </NoteItem>
            )}
          </AttentionRows>
        </Cause>
      )}
    </AttentionItem>
  )
}

const MISSED_JOB = {
  archive: {
    name: "Archive run",
    title: "The scheduled archive run didn't start",
    Action: RunNowAction,
  },
  parse: {
    name: "Parse run",
    title: "The scheduled parse run didn't start",
    Action: ParseNowAction,
  },
} as const

function MissedRunItem({
  job,
  at,
  next,
  onStarted,
}: Of<"MissedRun"> & {
  onStarted: (started: StartedRun) => void
}) {
  const { title, Action } = MISSED_JOB[job]
  return (
    <AttentionItem
      title={title}
      meta={`Due ${Effect.runSync(dateTime(at))}, and none since. The next is due ${Effect.runSync(dateTime(next))}.`}
      action={
        <Action
          inProgress={false}
          outlined
          onStarted={(id) => onStarted({ job, id })}
        />
      }
    />
  )
}

function LateReportsItem({ kind, months }: Of<"LateReports">) {
  // True too of one whose file a run couldn't store, which KSEI did publish.
  const them = months.length === 1 ? "it" : "them"
  return (
    <AttentionItem
      title={`${KIND_LABEL[kind]}: ${Effect.runSync(
        count(months.length, "late report", "late reports")
      )}`}
      meta={`The archive doesn't hold ${them}. KSEI may not have published ${them}.`}
    >
      <AttentionRows label="Late reports" rows={months} data>
        {({ month, deadline }) => (
          <NoteItem key={month}>
            <b className="font-semibold">{Effect.runSync(monthName(month))}:</b>{" "}
            due {Effect.runSync(datedTime(deadline))}
          </NoteItem>
        )}
      </AttentionRows>
    </AttentionItem>
  )
}

// Each problem is its job's or its kind's one, so a refresh keeps its item as
// it stands.
const keyOf = Effect.fnUntraced(function* (attention: KseiAttention) {
  switch (attention._tag) {
    case "MissedRun":
      return `${attention._tag}/${attention.job}`
    case "LateReports":
      return `${attention._tag}/${attention.kind}`
    default:
      return attention._tag
  }
})

// A run started from a missed run's item, which says it did. Its item goes
// once the run is listed, and the page then says it until the run ends.
interface StartedRun {
  readonly job: ScheduledKseiRun["job"]
  readonly id: RunId
}

// Whether `runs` say that the started run has ended, as RunEnds announces.
const hasEnded = Effect.fnUntraced(function* (
  { job, id }: StartedRun,
  runs: ReadonlyArray<KseiLoggedRun>
) {
  return runs.some(
    (run) =>
      (run.kind === "archive" ? "archive" : "parse") === job &&
      run.id === id &&
      run.outcome !== "running"
  )
})

/** What needs an admin, nothing when nothing does. */
export function KseiNeedsAttention({
  attention,
  runs,
}: {
  attention: ReadonlyArray<KseiAttention>
  // The day log's.
  runs: ReadonlyArray<KseiLoggedRun>
}) {
  const [started, setStarted] = useState<StartedRun>()
  const says =
    started !== undefined &&
    !attention.some(
      (each) => each._tag === "MissedRun" && each.job === started.job
    ) &&
    !Effect.runSync(hasEnded(started, runs))
  const list = attention.length > 0 && (
    <AttentionList>
      {attention.map((each) => {
        const key = Effect.runSync(keyOf(each))
        switch (each._tag) {
          case "ArchiveRun":
            return <ArchiveRunItem key={key} {...each} />
          case "ParseRun":
            return <ParseRunItem key={key} {...each} />
          case "MissedRun":
            return <MissedRunItem key={key} {...each} onStarted={setStarted} />
          case "LateReports":
            return <LateReportsItem key={key} {...each} />
        }
      })}
    </AttentionList>
  )
  return (
    <>
      {list}
      {/* Mounted before it has words, so they are announced. */}
      <p role="status" className={says ? "text-up text-[13px]" : "sr-only"}>
        {says && `${MISSED_JOB[started.job].name}: started ${started.id}.`}
      </p>
    </>
  )
}
