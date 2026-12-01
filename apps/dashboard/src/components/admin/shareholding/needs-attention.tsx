// The Shareholding archive's problems, worded: an item per Attention
// (server/shareholding/archive-status.ts).
import { IconFileAnalytics } from "@tabler/icons-react"
import { Effect } from "effect"
import { Fragment, useState } from "react"

import {
  AttentionError,
  AttentionItem,
  AttentionList,
  AttentionRows,
} from "@/components/admin/archive/attention"
import { NoteItem } from "@/components/admin/archive/notes"
import { RowRunAction } from "@/components/admin/archive/row-action"
import { count, dateTime } from "@/lib/format"
import type { RunId } from "@/server/archive/run"
import type {
  Attention,
  RunJob,
  ScheduledJob,
} from "@/server/shareholding/archive-status"
import { KIND_LABEL, PARSED_UNIT } from "@/server/shareholding/kind"
import { type LoggedRun, PARSED_KIND } from "@/server/shareholding/logged-runs"

import { JOB_START } from "./job-starts"
import { CompaniesNotRead, ListsKept } from "./profile-snapshot-notes"
import { type SectorRunNow, SectorRunAction } from "./sector-run"

type Of<Tag extends Attention["_tag"]> = Extract<
  Attention,
  { readonly _tag: Tag }
>

const NO_ERROR = "No error was recorded."

const STARTED_JOB = {
  ...KIND_LABEL,
  archive: "Archive run",
  "profile-snapshot": "Profile snapshots",
} as const satisfies Record<RunJob, string>

function ArchiveRunItem({ run, rerunning }: Of<"ArchiveRun">) {
  const { outcome, startedAt, notStored, error } = run
  const failed = outcome === "failed"
  const said = `Archive run, ${Effect.runSync(dateTime(startedAt))}.`
  return (
    <AttentionItem
      failed={failed}
      title={
        failed
          ? "The archive run failed"
          : notStored.length === 0
            ? "The archive run was partial"
            : Effect.runSync(
                count(
                  notStored.length,
                  "report could not be stored",
                  "reports could not be stored"
                )
              )
      }
      meta={`${said} ${
        failed
          ? "The next run will try again."
          : `The next run retries ${notStored.length === 1 ? "it" : "them"}.`
      }`}
      action={
        <RowRunAction
          label="Run now"
          job="Archive run"
          inProgress={rerunning}
          start={JOB_START.archive}
          outlined
        />
      }
    >
      {failed && <AttentionError>{error ?? NO_ERROR}</AttentionError>}
      {notStored.length > 0 && (
        <AttentionRows label="Not stored" rows={notStored} data>
          {(url) => <NoteItem key={url}>{url}</NoteItem>}
        </AttentionRows>
      )}
    </AttentionItem>
  )
}

function UnknownKindItem({ startedAt, reports }: Of<"UnknownKind">) {
  return (
    <AttentionItem
      title={`IDX listed ${Effect.runSync(
        count(
          reports.length,
          "report of an unknown kind",
          "reports of an unknown kind"
        )
      )}`}
      meta={
        <>
          Archive run, {Effect.runSync(dateTime(startedAt))}. Archived under{" "}
          <span className="font-data text-xs">other</span>. It needs a code
          change before {reports.length === 1 ? "it is" : "they are"} parsed.
        </>
      }
    >
      <AttentionRows label="Archived under other" rows={reports}>
        {({ sourceUrl, description }) => (
          <NoteItem key={sourceUrl}>
            {description}{" "}
            <span className="font-data text-secondary-text text-xs">
              {sourceUrl}
            </span>
          </NoteItem>
        )}
      </AttentionRows>
    </AttentionItem>
  )
}

function ParseRunItem({ kind, run, rerunning }: Of<"ParseRun">) {
  const { outcome, startedAt, parseFailures, error } = run
  const failed = outcome === "failed"
  const unit = PARSED_UNIT[kind]
  const unparsed = Effect.runSync(
    count(
      parseFailures.length,
      `${unit} could not be parsed`,
      `${unit}s could not be parsed`
    )
  )
  const keeps =
    parseFailures.length === 1
      ? `The ${unit} keeps its earlier parsed holdings`
      : `The ${unit}s keep their earlier parsed holdings`
  return (
    <AttentionItem
      failed={failed}
      title={`${KIND_LABEL[kind]}: ${failed ? "the parse run failed" : unparsed}`}
      meta={`Parse run, ${Effect.runSync(dateTime(startedAt))}. ${
        failed
          ? "The next run will try again."
          : `${keeps}; the next run tries again.`
      }`}
      action={
        <RowRunAction
          label="Parse now"
          job={KIND_LABEL[kind]}
          icon={IconFileAnalytics}
          inProgress={rerunning}
          start={JOB_START[kind]}
          outlined
        />
      }
    >
      {failed && <AttentionError>{error ?? NO_ERROR}</AttentionError>}
      {failed && parseFailures.length > 0 && (
        <p className="text-secondary-text mt-2 text-[13px] leading-5">
          {unparsed}. {keeps}.
        </p>
      )}
      {parseFailures.length > 0 && (
        <AttentionRows label="Parse failures" rows={parseFailures} data>
          {({ date, message }) => (
            <NoteItem key={date}>
              <b className="font-semibold">{date}:</b> {message}
            </NoteItem>
          )}
        </AttentionRows>
      )}
    </AttentionItem>
  )
}

// The companies a run couldn't read, then those with a list kept: how many,
// what follows, and which.
const snapshotLeft = Effect.fnUntraced(function* ({
  failures,
  kept,
}: Of<"ProfileSnapshot">["run"]) {
  const notRead = {
    says: yield* count(
      failures.length,
      "company could not be read",
      "companies could not be read"
    ),
    follows:
      failures.length === 1
        ? "It keeps its last copy; the next run reads it again."
        : "They keep their last copies; the next run reads them again.",
    list: <CompaniesNotRead failures={failures} />,
  }
  const emptied = {
    says: yield* count(
      kept.length,
      "company had a list come back empty",
      "companies had a list come back empty"
    ),
    follows: "The last copy, which had rows, is kept.",
    list: <ListsKept kept={kept} />,
  }
  return [
    ...(failures.length > 0 ? [notRead] : []),
    ...(kept.length > 0 ? [emptied] : []),
  ]
})

// A failed run's item is of its failure, and a partial one's of the first
// thing it left.
function ProfileSnapshotItem({ run, rerunning }: Of<"ProfileSnapshot">) {
  const failed = run.outcome === "failed"
  const left = Effect.runSync(snapshotLeft(run))
  const { says, follows } =
    failed || left[0] === undefined
      ? {
          says: `The profile snapshot run ${failed ? "failed" : "was partial"}`,
          follows: "The next run will try again.",
        }
      : left[0]
  return (
    <AttentionItem
      failed={failed}
      title={says}
      meta={`Profile snapshot run, ${Effect.runSync(dateTime(run.startedAt))}. ${follows}`}
      action={
        <RowRunAction
          label="Run now"
          job={STARTED_JOB["profile-snapshot"]}
          inProgress={rerunning}
          start={JOB_START["profile-snapshot"]}
          outlined
        />
      }
    >
      {failed && <AttentionError>{run.error ?? NO_ERROR}</AttentionError>}
      {left.map((each) => (
        <Fragment key={each.says}>
          {each.says !== says && (
            <p className="text-secondary-text mt-2 text-[13px] leading-5">
              {each.says}. {each.follows}
            </p>
          )}
          {each.list}
        </Fragment>
      ))}
    </AttentionItem>
  )
}

function SectorsItem({
  run,
  ranAt,
  sectorRun,
}: Of<"Sectors"> & { sectorRun: SectorRunNow }) {
  const failed = run._tag === "Failed"
  return (
    <AttentionItem
      failed={failed}
      title={
        failed ? "The sector run failed" : "The sector run kept the old table"
      }
      meta={`Sectors, ${Effect.runSync(dateTime(ranAt))}. The next run will try again.`}
      action={<SectorRunAction sectorRun={sectorRun} place="attention" />}
    >
      <AttentionError>{failed ? run.message : run.reason}</AttentionError>
    </AttentionItem>
  )
}

// A sector run is recorded only at its end, so one that died reads as one
// that never started.
const missedTitle = Effect.fnUntraced(function* (job: ScheduledJob) {
  if (job === "archive") return "The scheduled archive run didn't start"
  if (job === "profile-snapshot")
    return "The scheduled profile snapshot run didn't start"
  if (job === "sectors") return "The scheduled sector run wasn't recorded"
  return `${KIND_LABEL[job]}: the scheduled parse run didn't start`
})

// How a missed run's action is named.
const missedAction = Effect.fnUntraced(function* (job: RunJob) {
  if (job === "archive" || job === "profile-snapshot")
    return { label: "Run now", job: STARTED_JOB[job] }
  return { label: "Parse now", job: KIND_LABEL[job], icon: IconFileAnalytics }
})

function MissedRunItem({
  job,
  at,
  next,
  sectorRun,
  onStarted,
}: Of<"MissedRun"> & {
  sectorRun: SectorRunNow
  onStarted: (job: RunJob, id: RunId) => void
}) {
  return (
    <AttentionItem
      title={Effect.runSync(missedTitle(job))}
      meta={`Due ${Effect.runSync(dateTime(at))}, and none since. The next is due ${Effect.runSync(dateTime(next))}.`}
      action={
        job === "sectors" ? (
          <SectorRunAction sectorRun={sectorRun} place="missed" />
        ) : (
          <RowRunAction
            {...Effect.runSync(missedAction(job))}
            inProgress={false}
            start={JOB_START[job]}
            onStarted={(id) => onStarted(job, id)}
            outlined
          />
        )
      }
    />
  )
}

function LateReportsItem({ kind, reports }: Of<"LateReports">) {
  // True of one whose file a run couldn't store too, which IDX did publish.
  const them = reports.length === 1 ? "it" : "them"
  return (
    <AttentionItem
      title={`${KIND_LABEL[kind]}: ${Effect.runSync(
        count(reports.length, "late report", "late reports")
      )}`}
      meta={`The archive doesn't hold ${them}. IDX may not have published ${them}.`}
    >
      <AttentionRows label="Late reports" rows={reports} data>
        {({ date, deadline }) => (
          <NoteItem key={date}>
            <b className="font-semibold">{date}:</b> due{" "}
            {Effect.runSync(dateTime(deadline))}
          </NoteItem>
        )}
      </AttentionRows>
    </AttentionItem>
  )
}

// Each problem is its job's one, so a refresh keeps its item as it stands.
const keyOf = Effect.fnUntraced(function* (attention: Attention) {
  switch (attention._tag) {
    case "ParseRun":
    case "LateReports":
      return `${attention._tag}/${attention.kind}`
    case "MissedRun":
      return `${attention._tag}/${attention.job}`
    default:
      return attention._tag
  }
})

// A run started from a missed run's item, which says it did. Its item goes
// once the run is listed, and the page then says it until the run ends.
interface StartedRun {
  readonly job: RunJob
  readonly id: RunId
}

const LOGGED_JOB = {
  ...PARSED_KIND,
  archive: "archive",
  "profile-snapshot": "profile-snapshot",
} as const satisfies Record<LoggedRun["kind"], RunJob>

// Whether `runs` say that the started run has ended, as RunEnds announces.
const hasEnded = Effect.fnUntraced(function* (
  { job, id }: StartedRun,
  runs: ReadonlyArray<LoggedRun>
) {
  return runs.some(
    (run) =>
      LOGGED_JOB[run.kind] === job && run.id === id && run.outcome !== "running"
  )
})

/** What needs an admin, nothing when nothing does. */
export function NeedsAttention({
  attention,
  runs,
  sectorRun,
}: {
  attention: ReadonlyArray<Attention>
  // The day log's.
  runs: ReadonlyArray<LoggedRun>
  sectorRun: SectorRunNow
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
          case "UnknownKind":
            return <UnknownKindItem key={key} {...each} />
          case "ParseRun":
            return <ParseRunItem key={key} {...each} />
          case "ProfileSnapshot":
            return <ProfileSnapshotItem key={key} {...each} />
          case "Sectors":
            return <SectorsItem key={key} {...each} sectorRun={sectorRun} />
          case "LateReports":
            return <LateReportsItem key={key} {...each} />
          case "MissedRun":
            return (
              <MissedRunItem
                key={key}
                {...each}
                sectorRun={sectorRun}
                onStarted={(job, id) => setStarted({ job, id })}
              />
            )
        }
      })}
    </AttentionList>
  )
  return (
    <>
      {list}
      {/* Mounted before it has words, so they are announced. */}
      <p role="status" className={says ? "text-up text-[13px]" : "sr-only"}>
        {says && `${STARTED_JOB[started.job]}: started ${started.id}.`}
      </p>
    </>
  )
}
