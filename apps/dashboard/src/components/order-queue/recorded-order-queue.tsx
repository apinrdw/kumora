import { fetchOrderQueue } from "@workspace/client"
import type { OrderQueueAnswer } from "@workspace/relay"
import { DateTime, Effect, Option } from "effect"
import { useCallback, useEffect, useState } from "react"

import {
  useReplay,
  type ReplayCursor,
} from "@/components/market-live/replay-cursor"

import { OrderQueuePanel, type OrderQueueLoad } from "./order-queue-panel"

// The replay times an answer holds for, epoch millis: a snapshot from its
// fetch until the level's next one, none recorded until the first.
interface Held {
  readonly from: number
  readonly until: number
}

const heldOf = (answer: Option.Option<OrderQueueAnswer>) =>
  Effect.sync((): Held => {
    const shown = Option.getOrUndefined(answer)
    const until =
      shown?._tag === "Recorded" || shown?._tag === "NotRecorded"
        ? shown.until
        : undefined
    return {
      from:
        shown?._tag === "Recorded"
          ? DateTime.toEpochMillis(shown.fetchedAt)
          : -Infinity,
      until: until === undefined ? Infinity : DateTime.toEpochMillis(until),
    }
  })

// The time a replay asks at: at the close, the end of the day, so a level
// fetched after the close (its brokers shown) is read there.
// Decision: a day records only the Order queues viewers fetch
// (apps/dashboard/docs/adr/0178-a-day-records-only-the-order-queues-viewers-fetch.md)
const askedTime = (cursor: ReplayCursor) =>
  Effect.sync(() => {
    const { at } = cursor.state()
    return at >= cursor.day.close ? cursor.day.close + 86_400_000 : at
  })

type Props = Omit<
  Parameters<typeof OrderQueuePanel>[0],
  "load" | "replayAt"
> & {
  cursor: ReplayCursor
}

/**
 * A recorded day's Order queue at `level`: the level's latest snapshot at
 * or before the replay time, asked again when the replay time moves past
 * the snapshot's fetch time or the next one's.
 */
export function RecordedOrderQueue(props: Props) {
  // A new level starts over, asked at the replay time then.
  return (
    <LevelReplayed
      key={`${props.code} ${props.level.side} ${props.level.price}`}
      {...props}
    />
  )
}

function LevelReplayed({ cursor, ...panel }: Props) {
  const date = cursor.day.date
  // The replay time the level is asked at, and the times its answer holds.
  const [askedAt, setAskedAt] = useState(() =>
    Effect.runSync(askedTime(cursor))
  )
  const [held, setHeld] = useState<Held>()
  const load = useCallback<OrderQueueLoad>(
    (asked, price) =>
      fetchOrderQueue(date, {
        code: asked,
        price,
        at: DateTime.makeUnsafe(askedAt),
      }).pipe(
        Effect.tap((answer) =>
          Effect.flatMap(heldOf(answer), (next) =>
            Effect.sync(() => setHeld(next))
          )
        )
      ),
    [date, askedAt]
  )
  // Moving the replay time out of the held times asks again.
  useEffect(
    () =>
      cursor.subscribe(() => {
        const at = Effect.runSync(askedTime(cursor))
        if (held === undefined || (at >= held.from && at < held.until)) return
        setHeld(undefined)
        setAskedAt(at)
      }),
    [cursor, held]
  )
  const replayAt = useReplay(cursor, ({ at }) => Math.floor(at / 1_000) * 1_000)
  return <OrderQueuePanel {...panel} load={load} replayAt={replayAt} />
}
