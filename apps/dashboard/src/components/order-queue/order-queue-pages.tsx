// The Order queue's later pages (spec apinrdw/kumora#988, ticket #991): on a
// thick level, the next 100 orders load as the viewer nears the end of the
// rows loaded so far, each page after the last order of the one before.
import { clientRuntime } from "@workspace/client"
import type { OrderQueueAnswer, QueueOrder } from "@workspace/relay"
import { Effect, Fiber, Option, Predicate } from "effect"
import type { HttpClient } from "effect/http/HttpClient"
import { useCallback, useEffect, useRef, useState } from "react"

import { KButton } from "@/components/k"
import { signInAgain } from "@/components/market-live/sign-in-again"

type Fetched = Extract<OrderQueueAnswer, { _tag: "Fetched" }>

// Asks for the page after `cursor`, an order's full exchange order number.
type NextPage = (
  cursor: string
) => Effect.Effect<Option.Option<OrderQueueAnswer>, unknown, HttpClient>

type Phase = "idle" | "loading" | "failed"

// The pages loaded after one first page. A new first page (a Refresh, another
// level) starts over from it.
interface Pages {
  readonly first: Fetched
  readonly more: ReadonlyArray<QueueOrder>
  readonly hasNextPage: boolean
  readonly phase: Phase
}

const startingAt = (first: Fetched): Pages => ({
  first,
  more: [],
  hasNextPage: first.hasNextPage,
  phase: "idle",
})

// `page` added after the pages loaded so far.
const appended =
  (page: Fetched) =>
  (loaded: Pages): Pages => ({
    ...loaded,
    more: [...loaded.more, ...page.orders],
    // An empty page has no last order to go on from.
    hasNextPage: page.hasNextPage && page.orders.length > 0,
    phase: "idle",
  })

const failedAt = (loaded: Pages): Pages => ({ ...loaded, phase: "failed" })

/**
 * Every order loaded for `first`'s level, its first page and those loaded
 * after it, with `loadMore` to ask for the next page (when Stockbit has one
 * and none is loading or failed) and `retry` after a failed one.
 */
export function useOrderQueuePages(
  first: Fetched | undefined,
  nextPage: NextPage
) {
  const [kept, setKept] = useState<Pages>()
  const pages =
    first === undefined
      ? undefined
      : kept?.first === first
        ? kept
        : startingAt(first)
  const cursor = (pages?.more.at(-1) ?? first?.orders.at(-1))?.orderNumber
  const loading = pages?.phase === "loading"

  useEffect(() => {
    if (!loading || first === undefined || cursor === undefined) return
    const settle = (next: (loaded: Pages) => Pages) =>
      Effect.sync(() =>
        setKept((before) => (before?.first === first ? next(before) : before))
      )
    const failed = settle(failedAt)
    // A 401 sends the visitor to sign in; any other failure is shown.
    const fiber = clientRuntime.runFork(
      nextPage(cursor).pipe(
        Effect.matchEffect({
          onFailure: (error) =>
            Predicate.isTagged(error, "SignInRequired") ? signInAgain : failed,
          onSuccess: (answer) =>
            Option.isSome(answer) && answer.value._tag === "Fetched"
              ? settle(appended(answer.value))
              : failed,
        })
      )
    )
    return () => {
      clientRuntime.runFork(Fiber.interrupt(fiber))
    }
  }, [loading, first, cursor, nextPage])

  const ask = useCallback(
    (from: Phase) =>
      setKept((before) => {
        if (first === undefined) return before
        const loaded = before?.first === first ? before : startingAt(first)
        return loaded.hasNextPage && loaded.phase === from
          ? { ...loaded, phase: "loading" }
          : before
      }),
    [first]
  )
  return {
    orders: pages === undefined ? [] : [...pages.first.orders, ...pages.more],
    phase: pages?.hasNextPage === true ? pages.phase : undefined,
    loadMore: useCallback(() => ask("idle"), [ask]),
    retry: useCallback(() => ask("failed"), [ask]),
  }
}

/**
 * The end of the loaded rows: it asks for more while it is near the
 * viewer's view, and shows a page loading or failed, with Try again.
 */
export function OrderQueueEnd({
  phase,
  loadMore,
  retry,
}: {
  phase: Phase | undefined
  loadMore: () => void
  retry: () => void
}) {
  const end = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  // Watched only while Stockbit has a next page.
  const watched = phase !== undefined
  useEffect(() => {
    const target = end.current
    if (target === null || !watched) return
    // Near: within about ten rows below what the viewer sees.
    const observer = new IntersectionObserver(
      (entries) => setNear(entries.some((entry) => entry.isIntersecting)),
      { rootMargin: "0px 0px 240px 0px" }
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [watched])
  useEffect(() => {
    if (near && phase === "idle") loadMore()
  }, [near, phase, loadMore])
  return (
    <div
      ref={end}
      className="flex flex-col items-center gap-2 py-2 text-center text-[12px] text-muted-foreground"
    >
      {phase === "loading" && <p>Loading more orders…</p>}
      {phase === "failed" && (
        <>
          <p>The next orders didn't load: Stockbit didn't answer in time.</p>
          <KButton variant="secondary" size="sm" onClick={retry}>
            Try again
          </KButton>
        </>
      )}
    </div>
  )
}
