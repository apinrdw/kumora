// The disclosure archive's problems, worded: ATTENTION has, of each kind of
// DisclosureAttention (server/disclosures/disclosure-status.ts), its item, its
// clause of the status's sentence and what else the page asks of it.
import { IconFileAnalytics, IconUserDollar } from "@tabler/icons-react"
import { Effect } from "effect"
import type { ReactNode } from "react"

import {
  AttentionError,
  AttentionItem,
  AttentionRows,
} from "@/components/admin/archive/attention"
import { NoteItem } from "@/components/admin/archive/notes"
import { RowRunAction } from "@/components/admin/archive/row-action"
import { disclosureDayName } from "@/lib/disclosure-days"
import {
  OWNERSHIP_CHANGE_JOB,
  REGISTER_REPORT_JOB,
  REGISTER_REPORT_RUN_NAME,
} from "@/lib/disclosure-run-log"
import { count, dateTime } from "@/lib/format"
import { runDisclosuresNowFn } from "@/server/admin/disclosures.functions"
import { parseOwnershipChangesNowFn } from "@/server/admin/ownership-changes.functions"
import { parseRegisterReportsNowFn } from "@/server/admin/register-reports.functions"
import { RECENT_DAYS } from "@/server/disclosures/disclosure-day"
import type {
  DisclosureAttention,
  DisclosureStatus,
} from "@/server/disclosures/disclosure-status"

import { AttachmentLink, RetryButton } from "./attachment"
import { MORE_WAIT, ReportsNotParsed } from "./register-report-notes"
import { type AttachmentRetry, rowKey } from "./use-attachment-retry"

type Tag = DisclosureAttention["_tag"]

type ByTag = {
  readonly [T in Tag]: Extract<DisclosureAttention, { readonly _tag: T }>
}

type Of<T extends Tag> = ByTag[T]

const NO_ERROR = "No error was recorded."

// Run now, named for the problem it is beside.
function RunNow({ job, inProgress }: { job: string; inProgress: boolean }) {
  return (
    <RowRunAction
      label="Run now"
      job={job}
      inProgress={inProgress}
      start={runDisclosuresNowFn}
      outlined
    />
  )
}

interface ItemProps {
  // Whether a run is in progress, which refuses Run now and Try again.
  readonly inProgress: boolean
  // When the page read it.
  readonly now: string
  readonly retry: AttachmentRetry
  // Called with the rowKey of an attachment as it is tried.
  readonly onTry: (key: string) => void
}

function UnreadItem({
  since,
  failed,
  error,
  inProgress,
}: Of<"Unread"> & Pick<ItemProps, "inProgress">) {
  const from =
    since === null
      ? `in the last ${RECENT_DAYS} days`
      : `since ${Effect.runSync(dateTime(since))}`
  const runs =
    failed === 0
      ? "No run has ended since."
      : `${Effect.runSync(count(failed, "run", "runs"))} failed since.`
  return (
    <AttentionItem
      failed={failed > 0}
      title={`No run has read IDX's lists ${from}`}
      meta={`${runs} What IDX published meanwhile isn't stored until a run reads them.`}
      action={<RunNow job="to read IDX's lists" inProgress={inProgress} />}
    >
      {error !== null && <AttentionError>{error}</AttentionError>}
    </AttentionItem>
  )
}

function RunFailedItem({
  startedAt,
  error,
  inProgress,
}: Of<"RunFailed"> & Pick<ItemProps, "inProgress">) {
  return (
    <AttentionItem
      failed
      title="The last run failed"
      meta={`Disclosure run, ${Effect.runSync(dateTime(startedAt))}. This stage runs no schedule, so the next run is an admin's.`}
      action={<RunNow job="after the failed run" inProgress={inProgress} />}
    >
      <AttentionError>{error ?? NO_ERROR}</AttentionError>
    </AttentionItem>
  )
}

// When a day's attachments whose download is stuck become unavailable, and
// that a file storage refuses never does.
const stuckFollows = Effect.fnUntraced(function* (
  {
    total,
    downloads,
    unavailableFrom,
  }: NonNullable<Of<"StuckDay">["attachments"]>,
  now: string
) {
  const stored = total - downloads
  if (unavailableFrom === null)
    return "Storing failed, not the download: later runs try again."
  const which =
    downloads === 1 ? "The attachment becomes" : "The first attachment becomes"
  const when =
    Date.parse(unavailableFrom) > Date.parse(now)
      ? `at its first failed download from ${yield* dateTime(unavailableFrom)}`
      : "at its next failed download"
  return `${which} unavailable ${when}.${stored === 0 ? "" : ` ${yield* count(stored, "other file failed", "other files failed")} to be stored, which later runs try again.`}`
})

const stuckMeta = Effect.fnUntraced(function* (
  { attachments, unlisted }: Of<"StuckDay">,
  now: string
) {
  return [
    ...(attachments === null
      ? []
      : [
          `First failed ${yield* dateTime(attachments.since)}.`,
          yield* stuckFollows(attachments, now),
        ]),
    ...(unlisted === null
      ? []
      : [
          `Runs couldn't list the day ${
            unlisted.since === null
              ? `for at least ${yield* count(unlisted.days, "day", "days")}, last on ${yield* dateTime(unlisted.last)}`
              : `from ${yield* dateTime(unlisted.since)} to ${yield* dateTime(unlisted.last)}`
          }; the next run that takes it up tries again.`,
        ]),
  ].join(" ")
})

const stuckTitle = Effect.fnUntraced(function* ({
  day,
  attachments,
}: Of<"StuckDay">) {
  const name = yield* disclosureDayName(day)
  return attachments === null
    ? `${name} can't be listed`
    : `${yield* count(attachments.total, "attachment", "attachments")} of ${name} ${attachments.total === 1 ? "is" : "are"} stuck`
})

function StuckDayItem({
  inProgress,
  now,
  ...stuck
}: Of<"StuckDay"> & Pick<ItemProps, "inProgress" | "now">) {
  const { day, attachments, unlisted, paths } = stuck
  const more = (attachments?.total ?? 0) - paths.length
  return (
    <AttentionItem
      title={Effect.runSync(stuckTitle(stuck))}
      meta={Effect.runSync(stuckMeta(stuck, now))}
      action={
        <RunNow
          job={`for ${Effect.runSync(disclosureDayName(day))}`}
          inProgress={inProgress}
        />
      }
    >
      {unlisted !== null && <AttentionError>{unlisted.message}</AttentionError>}
      {paths.length > 0 && (
        <AttentionRows label="Stuck attachments" rows={paths} data>
          {({ disclosure, path, lastError, storageError }) => (
            <NoteItem key={`${disclosure} ${path}`}>
              {path}:{" "}
              {[
                ...(lastError === null ? [] : [lastError]),
                ...(storageError === null
                  ? []
                  : [`Not stored: ${storageError}`]),
              ].join("; ")}
            </NoteItem>
          )}
        </AttentionRows>
      )}
      {more > 0 && (
        <p className="num mt-1 text-xs leading-[18px] text-muted-foreground">
          {Effect.runSync(count(more, "more", "more"))} in the day&apos;s
          detail.
        </p>
      )}
    </AttentionItem>
  )
}

function UnavailableItem({
  attachment,
  inProgress,
  retry: { tries, start },
  onTry,
}: Of<"Unavailable"> & Pick<ItemProps, "inProgress" | "retry" | "onTry">) {
  const { path, day, unavailableAt, lastError } = attachment
  const key = Effect.runSync(rowKey(attachment))
  const tried = tries.get(key)
  return (
    <AttentionItem
      title={`An attachment of ${Effect.runSync(disclosureDayName(day))} became unavailable`}
      meta={`${Effect.runSync(dateTime(unavailableAt))}. No run tries it again.`}
      action={
        <RetryButton
          attachment={attachment}
          pending={tried?._tag === "Pending"}
          inProgress={inProgress}
          onTry={() => {
            onTry(key)
            start(attachment)
          }}
        />
      }
    >
      <div className="mt-1">
        <AttachmentLink path={path} />
      </div>
      <AttentionError>{lastError}</AttentionError>
      {tried?._tag === "Failed" && (
        <p className="text-down mt-2 text-[13px] leading-5 [overflow-wrap:anywhere]">
          {tried.message}
        </p>
      )}
    </AttentionItem>
  )
}

function SkippedEntriesItem({
  startedAt,
  total,
  skipped,
}: Of<"SkippedEntries">) {
  return (
    <AttentionItem
      title={Effect.runSync(
        count(
          total,
          "listing entry was skipped",
          "listing entries were skipped"
        )
      )}
      meta={`Disclosure run, ${Effect.runSync(dateTime(startedAt))}. The archive can't key or download ${total === 1 ? "it" : "them"}, and no run takes ${total === 1 ? "it" : "them"} up again: it needs a code change.`}
    >
      {/* Two entries may be skipped for the same words. */}
      <AttentionRows
        label="Skipped"
        rows={skipped.map((message, index) => ({ message, index }))}
        data
      >
        {({ message, index }) => <NoteItem key={index}>{message}</NoteItem>}
      </AttentionRows>
      {skipped.length < total && (
        <p className="num mt-1 text-xs leading-[18px] text-muted-foreground">
          The first {skipped.length} of {total}.
        </p>
      )}
    </AttentionItem>
  )
}

function ParseNow({ inProgress }: { inProgress: boolean }) {
  return (
    <RowRunAction
      label="Parse now"
      job={REGISTER_REPORT_JOB}
      icon={IconFileAnalytics}
      inProgress={inProgress}
      start={parseRegisterReportsNowFn}
      outlined
    />
  )
}

const notParsed = (reportsFailed: number) =>
  count(
    reportsFailed,
    "register report could not be parsed",
    "register reports could not be parsed"
  )

const FAILED_REPORTS =
  "A failed register report keeps its earlier rows. One that was read is read again only by a new parser version; one the run couldn't reach waits for the next."

function RegisterReportsItem({ run, rerunning }: Of<"RegisterReports">) {
  const { outcome, startedAt, reportsFailed, more, error } = run
  const failed = outcome === "failed"
  const said = Effect.runSync(notParsed(reportsFailed))
  return (
    <AttentionItem
      failed={failed}
      title={failed ? "The register-report parse run failed" : said}
      meta={`${REGISTER_REPORT_RUN_NAME}, ${Effect.runSync(dateTime(startedAt))}. ${
        failed ? "The next run will try again." : FAILED_REPORTS
      }`}
      action={<ParseNow inProgress={rerunning} />}
    >
      {failed && <AttentionError>{error ?? NO_ERROR}</AttentionError>}
      {failed && reportsFailed > 0 && (
        <p className="text-secondary-text mt-2 text-[13px] leading-5">
          {said}. {FAILED_REPORTS}
        </p>
      )}
      <ReportsNotParsed {...run} />
      {more && (
        <p className="text-secondary-text mt-2 text-[13px] leading-5">
          {MORE_WAIT}
        </p>
      )}
    </AttentionItem>
  )
}

function MissedParseItem({ at, next }: Of<"MissedParse">) {
  return (
    <AttentionItem
      title="The scheduled register-report parse run didn't start"
      meta={`Due ${Effect.runSync(dateTime(at))}, and none since. The next is due ${Effect.runSync(dateTime(next))}.`}
      action={<ParseNow inProgress={false} />}
    />
  )
}

const refusingTitle = Effect.fnUntraced(function* (since: string) {
  return `Workers AI has refused the ownership-change parse runs since ${yield* dateTime(since)}`
})

function WorkersAiRefusingItem({
  since,
  runs,
  error,
}: Of<"WorkersAiRefusing">) {
  return (
    <AttentionItem
      failed
      title={Effect.runSync(refusingTitle(since))}
      meta={`${Effect.runSync(count(runs, "run", "runs"))} left ownership changes waiting, with no answer from Workers AI. A stage without its binding, or Workers AI down, looks like this.`}
      action={
        <RowRunAction
          label="Parse now"
          job={OWNERSHIP_CHANGE_JOB}
          icon={IconUserDollar}
          inProgress={false}
          start={parseOwnershipChangesNowFn}
          outlined
        />
      }
    >
      <AttentionError>{error ?? NO_ERROR}</AttentionError>
    </AttentionItem>
  )
}

const unreadClause = Effect.fnUntraced(function* (since: string | null) {
  return since === null
    ? `no run has read IDX's lists in the last ${RECENT_DAYS} days`
    : `no run has read IDX's lists since ${yield* dateTime(since)}`
})

const stuckClauses = Effect.fnUntraced(function* (
  stuck: ReadonlyArray<Of<"StuckDay">>
) {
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

interface Kind<T extends Tag> {
  // What names one of them among its kind, so a refresh keeps its item.
  readonly nameOf: (attention: Of<T>) => Effect.Effect<string>
  // Whether its item has a Run now.
  readonly runNow: boolean
  readonly item: (attention: Of<T>, props: ItemProps) => ReactNode
  // What the status says of those there are, at least one.
  readonly clauses: (
    all: ReadonlyArray<Of<T>>,
    status: DisclosureStatus
  ) => Effect.Effect<ReadonlyArray<string>>
}

const ONLY = Effect.succeed("")

// In the order the status says them.
const ATTENTION: { readonly [T in Tag]: Kind<T> } = {
  Unread: {
    nameOf: () => ONLY,
    runNow: true,
    item: (attention, { inProgress }) => (
      <UnreadItem {...attention} inProgress={inProgress} />
    ),
    clauses: (all) => Effect.forEach(all, ({ since }) => unreadClause(since)),
  },
  RunFailed: {
    nameOf: () => ONLY,
    runNow: true,
    item: (attention, { inProgress }) => (
      <RunFailedItem {...attention} inProgress={inProgress} />
    ),
    clauses: () => Effect.succeed(["the last run failed"]),
  },
  StuckDay: {
    nameOf: ({ day }) => Effect.succeed(day),
    runNow: true,
    item: (attention, { inProgress, now }) => (
      <StuckDayItem {...attention} inProgress={inProgress} now={now} />
    ),
    clauses: stuckClauses,
  },
  Unavailable: {
    nameOf: ({ attachment }) => rowKey(attachment),
    runNow: false,
    item: (attention, { inProgress, retry, onTry }) => (
      <UnavailableItem
        {...attention}
        inProgress={inProgress}
        retry={retry}
        onTry={onTry}
      />
    ),
    clauses: (_, { newlyUnavailable }) =>
      Effect.map(
        count(
          newlyUnavailable,
          "attachment became unavailable",
          "attachments became unavailable"
        ),
        (clause) => [clause]
      ),
  },
  SkippedEntries: {
    nameOf: () => ONLY,
    runNow: false,
    item: (attention) => <SkippedEntriesItem {...attention} />,
    clauses: (all) =>
      Effect.forEach(all, ({ total }) =>
        Effect.map(
          count(total, "listing entry", "listing entries"),
          (entries) => `the last run skipped ${entries}`
        )
      ),
  },
  RegisterReports: {
    nameOf: () => ONLY,
    runNow: false,
    item: (attention) => <RegisterReportsItem {...attention} />,
    clauses: (all) =>
      Effect.forEach(all, ({ run }) =>
        run.outcome === "failed"
          ? Effect.succeed("the register-report parse run failed")
          : notParsed(run.reportsFailed)
      ),
  },
  MissedParse: {
    nameOf: () => ONLY,
    runNow: false,
    item: (attention) => <MissedParseItem {...attention} />,
    clauses: () =>
      Effect.succeed(["the scheduled register-report parse run didn't start"]),
  },
  WorkersAiRefusing: {
    nameOf: () => ONLY,
    runNow: false,
    item: (attention) => <WorkersAiRefusingItem {...attention} />,
    clauses: () =>
      Effect.succeed(["Workers AI refuses the ownership-change parse runs"]),
  },
}

const TAGS = Object.keys(ATTENTION) as ReadonlyArray<Tag>

/** What names a problem among them all, so a refresh keeps its item. */
export const attentionKey = Effect.fnUntraced(function* <T extends Tag>(
  attention: { readonly _tag: T } & Of<T>
) {
  return `${attention._tag}/${yield* ATTENTION[attention._tag].nameOf(attention)}`
})

/** Whether the item of one of `attention` has a Run now. */
export const hasRunNow = (attention: ReadonlyArray<DisclosureAttention>) =>
  Effect.succeed(attention.some(({ _tag }) => ATTENTION[_tag].runNow))

// The clauses of one kind.
const clausesOf = Effect.fnUntraced(function* <T extends Tag>(
  tag: T,
  status: DisclosureStatus
) {
  const all = status.attention.filter(
    (each): each is Of<T> & DisclosureAttention => each._tag === tag
  )
  return all.length === 0 ? [] : yield* ATTENTION[tag].clauses(all, status)
})

/** What the status says needs attention, a clause a kind of problem or more. */
export const attentionClauses = Effect.fnUntraced(function* (
  status: DisclosureStatus
) {
  return (yield* Effect.forEach(TAGS, (tag) => clausesOf(tag, status))).flat()
})

/** One problem's item. */
export function DisclosureAttentionItem<T extends Tag>({
  attention,
  ...props
}: { attention: { readonly _tag: T } & Of<T> } & ItemProps) {
  return ATTENTION[attention._tag].item(attention, props)
}
