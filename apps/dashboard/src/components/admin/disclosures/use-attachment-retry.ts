// What the page's Try again buttons do: one try of an attachment at a time,
// what is said of its last, and what is announced.
import { useRouter } from "@tanstack/react-router"
import { clientRuntime } from "@workspace/client"
import { loadServerFn } from "@workspace/server/loader"
import { Effect, Exit } from "effect"
import { useEffect, useEffectEvent, useRef, useState } from "react"

import { orSignInAgain } from "@/components/market-live/sign-in-again"
import type {
  RetryOutcome,
  UnavailableAttachmentRef,
} from "@/server/admin/disclosure-retry"

/** The server function that tries an attachment again. */
export type RetryAttachment = (options: {
  readonly data: UnavailableAttachmentRef
}) => Promise<RetryOutcome>

/** A row's try: under way, or how its last one failed. */
type Try =
  | { readonly _tag: "Pending" }
  | { readonly _tag: "Failed"; readonly message: string }

/** What names a row of the list: a path may be in several disclosures. */
export const rowKey = ({ disclosure, path }: UnavailableAttachmentRef) =>
  Effect.succeed(`${disclosure} ${path}`)

// Why a try stored nothing, as its row and the announcement say it;
// undefined once stored.
const failureOf = Effect.fnUntraced(function* (
  retry: RetryAttachment,
  attachment: UnavailableAttachmentRef
) {
  const { disclosure, path } = attachment
  const exit = yield* Effect.exit(
    orSignInAgain(loadServerFn(() => retry({ data: { disclosure, path } })))
  )
  return Exit.match(exit, {
    onSuccess: (outcome) =>
      outcome.stored ? undefined : `Still unavailable: ${outcome.reason}`,
    // A Conflict says why the server refused.
    onFailure: (cause) =>
      cause.reasons.flatMap((reason) =>
        reason._tag === "Fail" && reason.error._tag === "Conflict"
          ? [`Not tried: ${reason.error.message}`]
          : []
      )[0] ?? "Couldn't try it again.",
  })
})

interface Show {
  readonly row: (key: string, shown: Try | undefined) => void
  readonly announce: (message: string) => void
}

// The list is read again after every try: a failed one changed its row's
// last failure, and a refused one may be out of date.
const tryAgain = Effect.fnUntraced(function* (
  retry: RetryAttachment,
  attachment: UnavailableAttachmentRef,
  reload: Effect.Effect<void>,
  show: Show
) {
  const key = yield* rowKey(attachment)
  yield* Effect.sync(() => {
    show.row(key, { _tag: "Pending" })
    show.announce(`Trying ${attachment.path} again…`)
  })
  const failure = yield* failureOf(retry, attachment)
  yield* reload
  yield* Effect.sync(() => {
    show.row(
      key,
      failure === undefined ? undefined : { _tag: "Failed", message: failure }
    )
    show.announce(
      failure === undefined
        ? `Stored ${attachment.path}.`
        : `${attachment.path}. ${failure}`
    )
  })
})

/**
 * Notes the attachment a list of `attachments` tried last, by its rowKey. A
 * stored one's row leaves the list and takes its button along, which drops
 * focus to the body: it goes to what `landing` answers then.
 */
export function useStoredLanding(
  attachments: ReadonlyArray<UnavailableAttachmentRef>,
  landing: () => HTMLElement | null
) {
  const lastTried = useRef<string | undefined>(undefined)
  const land = useEffectEvent(() => landing()?.focus({ preventScroll: true }))
  useEffect(() => {
    const key = lastTried.current
    if (
      key === undefined ||
      attachments.some((each) => Effect.runSync(rowKey(each)) === key)
    )
      return
    lastTried.current = undefined
    if (document.activeElement === document.body) land()
  }, [attachments])
  return (key: string) => {
    lastTried.current = key
  }
}

/**
 * Trying attachments again through `retry`: each one's try, what is
 * announced, and what its buttons start. One under way starts no second try,
 * whichever button is pressed.
 */
export function useAttachmentRetry(retry: RetryAttachment) {
  const router = useRouter()
  const [tries, setTries] = useState<ReadonlyMap<string, Try>>(new Map())
  const [announced, announce] = useState("")
  const start = (attachment: UnavailableAttachmentRef) => {
    if (tries.get(Effect.runSync(rowKey(attachment)))?._tag === "Pending")
      return
    clientRuntime.runFork(
      tryAgain(
        retry,
        attachment,
        Effect.promise(() => router.invalidate()),
        {
          announce,
          row: (key, shown) =>
            setTries((before) => {
              const after = new Map(before)
              if (shown === undefined) after.delete(key)
              else after.set(key, shown)
              return after
            }),
        }
      )
    )
  }
  return { tries, announced, start }
}

export type AttachmentRetry = ReturnType<typeof useAttachmentRetry>
