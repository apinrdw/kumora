// The Order queue's later pages (spec apinrdw/kumora#988, ticket #991): on a
// thick level, the next 100 orders load as the viewer nears the end of the
// rows loaded so far, each page from the cursor the one before named: its
// last row as Stockbit sent it, shown or left out as unreadable.
// Decision: nothing is worked out past an Order queue row that doesn't read
// (packages/relay/docs/adr/0034-nothing-is-worked-out-past-an-order-queue-row-that-doesn-t-read.md)
import {
  joinOrderQueuePage,
  type FetchedOrderQueue,
  type OrderQueueAnswer,
  type OrderQueueCursor,
  type OrderQueueOrders,
} from "@workspace/relay"
import { Effect, Fiber, Option, Predicate } from "effect"
import type { HttpClient } from "effect/http/HttpClient"
import { useCallback, useEffect, useRef, useState } from "react"

import { marketRuntime } from "@/components/market-runtime"
import { KButton } from "@/components/k/button"
import { signInAgain } from "@/components/market-live/sign-in-again"

// Asks for the page after `cursor`, an order's full exchange order number.
type NextPage = (
  cursor: OrderQueueCursor
) => Effect.Effect<Option.Option<OrderQueueAnswer>, unknown, HttpClient>

// A page failed: "late" when the day's wait for Stockbit ran out, "failed"
// when it was refused or failed on the way.
type Phase = "idle" | "loading" | "failed" | "late"

// One first page and those loaded after it, joined, with the cursor of the
// page after the last, if Stockbit holds one. A new first page (a Refresh,
// another level) starts over from it.
interface Pages {
  readonly first: FetchedOrderQueue
  readonly loaded: OrderQueueOrders
  readonly next: OrderQueueCursor | undefined
  readonly phase: Phase
}

// A first page with none loaded after it yet.
const startingAt = (first: FetchedOrderQueue) =>
  Effect.succeed<Pages>({
    first,
    loaded: first,
    next: first.next,
    phase: "idle",
  })

/**
 * What is `loaded` of `first`'s level, its first page and those after it,
 * with `loadMore` to ask for the next page (when Stockbit has one and none
 * is loading or failed) and `retry` after a failed one.
 */
export function useOrderQueuePages(
  first: FetchedOrderQueue | undefined,
  nextPage: NextPage
) {
  const [kept, setKept] = useState<Pages>()
  const pages =
    first === undefined
      ? undefined
      : kept?.first === first
        ? kept
        : Effect.runSync(startingAt(first))
  const cursor = pages?.next
  const loading = pages?.phase === "loading"

  useEffect(() => {
    if (!loading || first === undefined || cursor === undefined) return
    const settle = (next: (before: Pages) => Pages) =>
      Effect.sync(() =>
        setKept((before) => (before?.first === first ? next(before) : before))
      )
    const failed = (error: unknown) =>
      settle((before) => ({
        ...before,
        phase: Predicate.isTagged(error, "OrderQueueTimedOut")
          ? "late"
          : "failed",
      }))
    // `page` added after the pages loaded so far.
    const appended = (page: FetchedOrderQueue) =>
      settle((before) => ({
        ...before,
        loaded: Effect.runSync(joinOrderQueuePage(before.loaded, page)),
        next: page.next,
        phase: "idle",
      }))
    // A 401 sends the visitor to sign in; any other failure is shown.
    const fiber = marketRuntime.runFork(
      nextPage(cursor).pipe(
        Effect.matchEffect({
          onFailure: (error) =>
            Predicate.isTagged(error, "SignInRequired")
              ? signInAgain
              : failed(error),
          onSuccess: (answer) =>
            Option.isSome(answer) && answer.value._tag === "Fetched"
              ? appended(answer.value)
              : failed(answer),
        })
      )
    )
    return () => {
      marketRuntime.runFork(Fiber.interrupt(fiber))
    }
  }, [loading, first, cursor, nextPage])

  const ask = useCallback(
    (from: ReadonlyArray<Phase>) =>
      setKept((before) => {
        if (first === undefined) return before
        const asking =
          before?.first === first ? before : Effect.runSync(startingAt(first))
        return asking.next !== undefined && from.includes(asking.phase)
          ? { ...asking, phase: "loading" }
          : before
      }),
    [first]
  )
  return {
    loaded: pages?.loaded,
    phase: pages?.next === undefined ? undefined : pages.phase,
    loadMore: useCallback(() => ask(["idle"]), [ask]),
    retry: useCallback(() => ask(["failed", "late"]), [ask]),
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
      {(phase === "failed" || phase === "late") && (
        <>
          <p>
            {phase === "late"
              ? "The next orders didn't load: Stockbit didn't answer in time."
              : "The next orders didn't load: Stockbit refused them, or the relay couldn't fetch them."}
          </p>
          <KButton variant="secondary" size="sm" onClick={retry}>
            Try again
          </KButton>
        </>
      )}
    </div>
  )
}
