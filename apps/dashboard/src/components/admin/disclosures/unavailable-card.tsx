import {
  IconChevronDown,
  IconExternalLink,
  IconRefresh,
} from "@tabler/icons-react"
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible"
import { cn } from "@workspace/ui/lib/utils"
import { Duration, Effect } from "effect"
import { type ReactNode, useEffect, useId, useRef } from "react"

import { KButton, kFocus } from "@/components/k"
import { count, dateTime } from "@/lib/format"
import { UNAVAILABLE_AFTER } from "@/server/disclosures/disclosure-day"
import type { UnavailableAttachments } from "@/server/disclosures/disclosure-index"
import { attachmentUrl } from "@/server/disclosures/key"

import {
  type RetryAttachment,
  rowKey,
  useAttachmentRetry,
} from "./use-attachment-retry"

type Attachment = UnavailableAttachments["attachments"][number]

// The words of the server's refusal (server/admin/disclosures.ts).
const IN_PROGRESS = "A run is in progress"

// How long a run tries an attachment before it is unavailable.
const SPAN = `${Duration.toDays(UNAVAILABLE_AFTER)} days`

function Detail({
  term,
  data = false,
  children,
}: {
  term: string
  data?: boolean
  children: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-wrap gap-x-1.5">
      <dt className="text-muted-foreground">{term}</dt>
      <dd
        className={cn(
          "text-secondary-text min-w-0 [overflow-wrap:anywhere]",
          data && "font-data text-xs leading-5"
        )}
      >
        {children}
      </dd>
    </div>
  )
}

function Row({
  attachment,
  pending,
  failure,
  inProgress,
  onTry,
}: {
  attachment: Attachment
  pending: boolean
  // How its last try failed, this visit.
  failure: string | undefined
  inProgress: boolean
  onTry: () => void
}) {
  const { disclosure, path, day } = attachment
  return (
    <li className="flex flex-col items-start gap-3 border-t border-border px-5 py-4 sm:flex-row sm:justify-between sm:gap-6">
      <div className="flex min-w-0 flex-col gap-1.5">
        <a
          href={Effect.runSync(attachmentUrl(path))}
          target="_blank"
          rel="noreferrer"
          className={cn(
            "font-data inline-block min-h-6 rounded-xs text-xs leading-6 break-all text-primary hover:underline",
            kFocus
          )}
        >
          {path}
          <IconExternalLink
            aria-hidden
            className="ml-1 inline size-3.5 align-[-2px]"
            stroke={1.75}
          />
          <span className="sr-only"> (opens on IDX in a new tab)</span>
        </a>
        <dl className="flex flex-wrap gap-x-5 gap-y-0.5 text-[13px] leading-5">
          <Detail term="Disclosure" data>
            {disclosure}
          </Detail>
          <Detail term="Disclosure day" data>
            {day}
          </Detail>
          <Detail term="Unavailable since">
            {Effect.runSync(dateTime(attachment.unavailableAt))}
          </Detail>
          <Detail term="First failed">
            {Effect.runSync(dateTime(attachment.firstFailedAt))}
          </Detail>
          <Detail term="Last failure">{attachment.lastError}</Detail>
        </dl>
        {failure !== undefined && (
          <p className="text-down text-[13px] leading-5 [overflow-wrap:anywhere]">
            {failure}
          </p>
        )}
      </div>
      {/* Pending is aria-disabled, not disabled, so the button keeps focus. */}
      <KButton
        variant="secondary"
        size="sm"
        icon={IconRefresh}
        disabled={inProgress && !pending}
        aria-disabled={pending || undefined}
        aria-busy={pending || undefined}
        title={inProgress ? IN_PROGRESS : undefined}
        className={cn(
          "shrink-0",
          pending &&
            "cursor-progress opacity-50 motion-safe:[&_svg]:animate-spin"
        )}
        onClick={onTry}
      >
        {pending ? "Trying again…" : "Try again"}
        <span className="sr-only">
          {" "}
          {path} of {disclosure}
        </span>
      </KButton>
    </li>
  )
}

/**
 * The attachments IDX lists that no run could download for
 * UNAVAILABLE_AFTER, newest first, closed until opened and hidden with none.
 * No run tries them again (server/disclosures/disclosure-index.ts); Try
 * again downloads one now through `retry`, while no run is in progress.
 */
export function DisclosureUnavailableCard({
  unavailable: { total, attachments },
  inProgress,
  retry,
}: {
  unavailable: UnavailableAttachments
  inProgress: boolean
  retry: RetryAttachment
}) {
  const id = useId()
  const { tries, announced, start } = useAttachmentRetry(retry)
  const trigger = useRef<HTMLButtonElement>(null)
  const status = useRef<HTMLParagraphElement>(null)
  // The row tried last. A stored row leaves the list and takes
  // its button along, which drops focus to the body: it goes to the list's
  // trigger, or to what was announced once the list is hidden.
  const lastTried = useRef<string | undefined>(undefined)
  useEffect(() => {
    const key = lastTried.current
    if (
      key === undefined ||
      attachments.some((each) => Effect.runSync(rowKey(each)) === key)
    )
      return
    lastTried.current = undefined
    if (document.activeElement === document.body)
      (trigger.current ?? status.current)?.focus({ preventScroll: true })
  }, [attachments])
  return (
    <>
      {total > 0 && (
        <Collapsible
          render={<section aria-labelledby={id} />}
          className="bg-surface min-w-0 overflow-hidden rounded-md border border-border text-sm text-foreground"
        >
          <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-4">
            <h2 className="text-xl leading-7 font-semibold tracking-[-0.01em]">
              <CollapsibleTrigger
                ref={trigger}
                className={cn(
                  "group flex items-center gap-2 rounded-xs text-left",
                  kFocus
                )}
              >
                <IconChevronDown
                  aria-hidden
                  className="size-4 shrink-0 -rotate-90 group-aria-expanded:rotate-0"
                  stroke={1.75}
                />
                <span id={id}>Unavailable attachments</span>{" "}
                <span className="font-data text-secondary-text text-[13px] font-normal">
                  {total}
                </span>
              </CollapsibleTrigger>
            </h2>
            <p className="text-secondary-text text-[13px]">
              Failed for {SPAN}. No run tries these again. You can.
            </p>
          </header>
          <CollapsiblePanel hiddenUntilFound>
            {inProgress && (
              <p className="text-secondary-text border-t border-border px-5 py-3 text-[13px]">
                {IN_PROGRESS}. Try again once it ends.
              </p>
            )}
            <ul aria-labelledby={id}>
              {attachments.map((attachment) => {
                const key = Effect.runSync(rowKey(attachment))
                const tried = tries.get(key)
                return (
                  <Row
                    key={key}
                    attachment={attachment}
                    pending={tried?._tag === "Pending"}
                    failure={
                      tried?._tag === "Failed" ? tried.message : undefined
                    }
                    inProgress={inProgress}
                    onTry={() => {
                      lastTried.current = key
                      start(attachment)
                    }}
                  />
                )
              })}
            </ul>
            {attachments.length < total && (
              <p className="text-secondary-text border-t border-border px-5 py-3 text-[13px]">
                The newest {attachments.length} of{" "}
                {Effect.runSync(count(total, "attachment", "attachments"))}.
              </p>
            )}
          </CollapsiblePanel>
        </Collapsible>
      )}
      {/* Always there, so what it says is announced even once the last
          attachment is stored and the list hidden. */}
      <p
        ref={status}
        role="status"
        tabIndex={-1}
        className={
          announced === ""
            ? "sr-only"
            : "text-secondary-text text-[13px] [overflow-wrap:anywhere] outline-none"
        }
      >
        {announced}
      </p>
    </>
  )
}
