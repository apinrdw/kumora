// The Order queue's later pages (spec apinrdw/kumora#988, ticket #991): on a
// thick level, the next 100 orders load as the viewer nears the end of the
// rows loaded so far, each page from the cursor the one before named: its
// last row as Stockbit sent it, shown or left out as unreadable.
import { clientRuntime } from "@workspace/client"
import type {
  FetchedOrderQueue,
  OrderQueueAnswer,
  OrderQueueCursor,
  QueueOrder,
} from "@workspace/relay"
import { Effect, Fiber, Option, Predicate } from "effect"
import type { HttpClient } from "effect/http/HttpClient"
import { useCallback, useEffect, useRef, useState } from "react"

import { KButton } from "@/components/k"
import { signInAgain } from "@/components/market-live/sign-in-again"

// Asks for the page after `cursor`, an order's full exchange order number.
type NextPage = (
  cursor: OrderQueueCursor
) => Effect.Effect<Option.Option<OrderQueueAnswer>, unknown, HttpClient>

// A page failed: "late" when the day's wait for Stockbit ran out, "failed"
// when it was refused or failed on the way.
type Phase = "idle" | "loading" | "failed" | "late"

// The pages loaded after one first page: their orders, the cursor of the
// page after the last, if Stockbit holds one, and how many rows of them all
// didn't read. A new first page (a Refresh, another level) starts over from
// it.
interface Pages {
  readonly first: FetchedOrderQueue
  readonly more: ReadonlyArray<QueueOrder>
  readonly next: OrderQueueCursor | undefined
  readonly unread: number
  readonly phase: Phase
}

// A first page with none loaded after it yet.
const startingAt = (first: FetchedOrderQueue) =>
  Effect.succeed<Pages>({
    first,
    more: [],
    next: first.next,
    unread: first.unread ?? 0,
    phase: "idle",
  })

/**
 * Every order loaded for `first`'s level, its first page and those loaded
 * after it, and how many of their rows didn't read, with `loadMore` to ask
 * for the next page (when Stockbit has one and none is loading or failed)
 * and `retry` after a failed one.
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
    const settle = (next: (loaded: Pages) => Pages) =>
      Effect.sync(() =>
        setKept((before) => (before?.first === first ? next(before) : before))
      )
    const failed = (error: unknown) =>
      settle((loaded) => ({
        ...loaded,
        phase: Predicate.isTagged(error, "OrderQueueTimedOut")
          ? "late"
          : "failed",
      }))
    // `page` added after the pages loaded so far.
    const appended = (page: FetchedOrderQueue) =>
      settle((loaded) => ({
        ...loaded,
        more: [...loaded.more, ...page.orders],
        next: page.next,
        unread: loaded.unread + (page.unread ?? 0),
        phase: "idle",
      }))
    // A 401 sends the visitor to sign in; any other failure is shown.
    const fiber = clientRuntime.runFork(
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
      clientRuntime.runFork(Fiber.interrupt(fiber))
    }
  }, [loading, first, cursor, nextPage])

  const ask = useCallback(
    (from: ReadonlyArray<Phase>) =>
      setKept((before) => {
        if (first === undefined) return before
        const loaded =
          before?.first === first ? before : Effect.runSync(startingAt(first))
        return loaded.next !== undefined && from.includes(loaded.phase)
          ? { ...loaded, phase: "loading" }
          : before
      }),
    [first]
  )
  return {
    orders: pages === undefined ? [] : [...pages.first.orders, ...pages.more],
    unread: pages?.unread ?? 0,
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
