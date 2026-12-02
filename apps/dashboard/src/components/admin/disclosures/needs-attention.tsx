// The Disclosures page's list of what needs an admin: an item per
// DisclosureAttention (attention-items.tsx).
import { Effect } from "effect"
import type { RefObject } from "react"

import { AttentionList } from "@/components/admin/archive/attention"
import { BoundedRows } from "@/components/k/bounded-rows"
import { count } from "@/lib/format"
import type { DisclosureAttention } from "@/server/disclosures/disclosure-status"

import { attentionKey, DisclosureAttentionItem } from "./attention-items"
import { type AttachmentRetry, useStoredLanding } from "./use-attachment-retry"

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
  const unavailable = attention.flatMap((each) =>
    each._tag === "Unavailable" ? [each.attachment] : []
  )
  const onTry = useStoredLanding(unavailable, () => landing.current)
  if (attention.length === 0) return null
  const listed = unavailable.length
  return (
    <AttentionList>
      {/* Decision: a page renders a list of stored rows through BoundedRows
          (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
      <BoundedRows rows={attention}>
        {(each) => (
          <DisclosureAttentionItem
            key={Effect.runSync(attentionKey(each))}
            attention={each}
            inProgress={inProgress}
            now={now}
            retry={retry}
            onTry={onTry}
          />
        )}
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
