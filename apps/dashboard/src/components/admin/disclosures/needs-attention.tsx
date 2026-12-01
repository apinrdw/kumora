// The disclosure archive's problems, worded: an item per DisclosureAttention
// (server/disclosures/disclosure-status.ts).
import { Effect } from "effect"
import { type RefObject, useEffect, useRef } from "react"

import {
  AttentionError,
  AttentionItem,
  AttentionList,
  AttentionRows,
} from "@/components/admin/archive/attention"
import { NoteItem } from "@/components/admin/archive/notes"
import { RowRunAction } from "@/components/admin/archive/row-action"
import { BoundedRows } from "@/components/k/bounded-rows"
import { disclosureDayName } from "@/lib/disclosure-days"
import { count, dateTime } from "@/lib/format"
import { runDisclosuresNowFn } from "@/server/admin/disclosures.functions"
import { RECENT_DAYS } from "@/server/disclosures/disclosure-day"
import type { DisclosureAttention } from "@/server/disclosures/disclosure-status"

import { AttachmentLink, RetryButton } from "./attachment"
import { type AttachmentRetry, rowKey } from "./use-attachment-retry"

type Of<Tag extends DisclosureAttention["_tag"]> = Extract<
  DisclosureAttention,
  { readonly _tag: Tag }
>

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
}

function UnreadItem({
  since,
  failed,
  error,
  inProgress,
}: Of<"Unread"> & ItemProps) {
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
}: Of<"RunFailed"> & ItemProps) {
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

// When the stuck downloads of a day become unavailable, and that a file
// storage refuses never does.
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
    return "Storing failed, not the download: every run tries again."
  const which =
    downloads === 1 ? "The download becomes" : "The first download becomes"
  const when =
    Date.parse(unavailableFrom) > Date.parse(now)
      ? `at the first failure from ${yield* dateTime(unavailableFrom)}`
      : "at its next failure"
  return `${which} unavailable ${when}.${stored === 0 ? "" : ` ${yield* count(stored, "other file failed", "other files failed")} to be stored, which every run tries again.`}`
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
}: Of<"StuckDay"> & ItemProps & { now: string }) {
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
}: Of<"Unavailable"> &
  ItemProps & { retry: AttachmentRetry; onTry: (key: string) => void }) {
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

// A refresh keeps each problem's item as it stands.
const keyOf = Effect.fnUntraced(function* (attention: DisclosureAttention) {
  switch (attention._tag) {
    case "StuckDay":
      return `${attention._tag}/${attention.day}`
    case "Unavailable":
      return `${attention._tag}/${yield* rowKey(attention.attachment)}`
    default:
      return attention._tag
  }
})

// Notes the attachment an item tried last. A stored one's item leaves the
// list and takes its button along, which drops focus to the body: it goes to
// `landing`.
function useStoredLanding(
  attention: ReadonlyArray<DisclosureAttention>,
  landing: RefObject<HTMLElement | null>
) {
  const lastTried = useRef<string | undefined>(undefined)
  useEffect(() => {
    const key = lastTried.current
    const listed = attention.some(
      (each) =>
        each._tag === "Unavailable" &&
        Effect.runSync(rowKey(each.attachment)) === key
    )
    if (key === undefined || listed) return
    lastTried.current = undefined
    if (document.activeElement === document.body)
      landing.current?.focus({ preventScroll: true })
  }, [attention, landing])
  return (key: string) => {
    lastTried.current = key
  }
}

/** What needs an admin, nothing when nothing does. */
export function DisclosureNeedsAttention({
  attention,
  newlyUnavailable,
  now,
  inProgress,
  retry,
  landing,
}: {
  attention: ReadonlyArray<DisclosureAttention>
  // How many attachments became unavailable lately, listed here or not.
  newlyUnavailable: number
  // When the page read it.
  now: string
  inProgress: boolean
  retry: AttachmentRetry
  // Takes the focus from a Try again that stored its attachment.
  landing: RefObject<HTMLElement | null>
}) {
  const onTry = useStoredLanding(attention, landing)
  if (attention.length === 0) return null
  const listed = attention.filter(({ _tag }) => _tag === "Unavailable").length
  return (
    <AttentionList>
      {/* Decision: a page renders a list of stored rows through BoundedRows
          (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
      <BoundedRows rows={attention}>
        {(each) => {
          const key = Effect.runSync(keyOf(each))
          const shared = { inProgress }
          switch (each._tag) {
            case "Unread":
              return <UnreadItem key={key} {...each} {...shared} />
            case "RunFailed":
              return <RunFailedItem key={key} {...each} {...shared} />
            case "StuckDay":
              return <StuckDayItem key={key} {...each} {...shared} now={now} />
            case "Unavailable":
              return (
                <UnavailableItem
                  key={key}
                  {...each}
                  {...shared}
                  retry={retry}
                  onTry={onTry}
                />
              )
            case "SkippedEntries":
              return <SkippedEntriesItem key={key} {...each} />
          }
        }}
      </BoundedRows>
      {listed < newlyUnavailable && (
        <li className="num text-secondary-text px-4 py-3 text-[13px] leading-5">
          The newest {listed} of{" "}
          {Effect.runSync(count(newlyUnavailable, "attachment", "attachments"))}{" "}
          that became unavailable.
        </li>
      )}
    </AttentionList>
  )
}
