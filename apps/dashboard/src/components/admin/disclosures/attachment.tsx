// An attachment as the Disclosures page links it to IDX, and the button that
// tries an unavailable one again.
import { IconExternalLink, IconRefresh } from "@tabler/icons-react"
import { useHydrated } from "@tanstack/react-router"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { RUN_IN_PROGRESS } from "@/components/admin/archive/last-run-card"
import { KButton, kFocus } from "@/components/k"
import type { UnavailableAttachmentRef } from "@/server/admin/disclosure-retry"
import { attachmentUrl } from "@/server/disclosures/key"

/** Its path, which opens the file on IDX in a new tab. */
export function AttachmentLink({ path }: { path: string }) {
  return (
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
  )
}

/** Try again, `pending` while a try is under way, and disabled while a run is
 * in progress, as before the page hydrates. */
export function RetryButton({
  attachment: { disclosure, path },
  pending,
  inProgress,
  onTry,
  className,
}: {
  attachment: UnavailableAttachmentRef
  pending: boolean
  inProgress: boolean
  onTry: () => void
  className?: string
}) {
  const hydrated = useHydrated()
  return (
    // Pending is aria-disabled, not disabled, so the button keeps focus, and a
    // run that starts doesn't take it.
    <KButton
      variant="secondary"
      size="sm"
      icon={IconRefresh}
      disabled={!hydrated || (inProgress && !pending)}
      focusableWhenDisabled={hydrated}
      {...(pending && { "aria-disabled": true })}
      aria-busy={pending || undefined}
      title={inProgress ? RUN_IN_PROGRESS : undefined}
      className={cn(
        "data-disabled:pointer-events-none data-disabled:opacity-50",
        pending &&
          "cursor-progress opacity-50 motion-safe:[&_svg]:animate-spin",
        className
      )}
      onClick={onTry}
    >
      {pending ? "Trying again…" : "Try again"}
      <span className="sr-only">
        {" "}
        {path} of {disclosure}
      </span>
    </KButton>
  )
}
