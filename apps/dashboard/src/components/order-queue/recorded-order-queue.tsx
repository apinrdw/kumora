import { fetchOrderQueue } from "@workspace/client"
import type { OrderQueueAnswer, StockCode } from "@workspace/relay"
import { DateTime, Effect, Option } from "effect"
import { useCallback, useEffect, useState } from "react"

import {
  useReplay,
  type ReplayCursor,
} from "@/components/market-live/replay-cursor"

import {
  OrderQueuePanel,
  type OrderQueueLevel,
  type OrderQueueLoad,
} from "./order-queue-panel"

// The replay times an answer holds for, epoch millis: a snapshot from its
// fetch until the level's next one, none recorded until the first.
interface Held {
  readonly from: number
  readonly until: number
}

const heldOf = (answer: Option.Option<OrderQueueAnswer>): Held => {
  const shown = Option.getOrUndefined(answer)
  const bound = (at: DateTime.Utc | undefined, otherwise: number) =>
    at === undefined ? otherwise : DateTime.toEpochMillis(at)
  switch (shown?._tag) {
    case "Recorded":
      return {
        from: DateTime.toEpochMillis(shown.fetchedAt),
        until: bound(shown.until, Infinity),
      }
    case "NotRecorded":
      return { from: -Infinity, until: bound(shown.until, Infinity) }
    default:
      return { from: -Infinity, until: Infinity }
  }
}

// The time a replay asks at: at the close, the end of the day, so a level
// fetched after the close (its brokers shown) is read there.
// Decision: a day records only the Order queues viewers fetch
// (apps/dashboard/docs/adr/0178-a-day-records-only-the-order-queues-viewers-fetch.md)
const askedTime = (cursor: ReplayCursor, at: number) =>
  at >= cursor.day.close ? cursor.day.close + 86_400_000 : at

/**
 * A recorded day's Order queue at `level`: the level's latest snapshot at
 * or before the replay time, asked again when the replay time moves past
 * the snapshot's fetch time or the next one's.
 */
export function RecordedOrderQueue(props: {
  code: StockCode
  level: OrderQueueLevel
  cursor: ReplayCursor
  onClose: () => void
}) {
  // A new level starts over, asked at the replay time then.
  return (
    <LevelReplayed
      key={`${props.code} ${props.level.side} ${props.level.price}`}
      {...props}
    />
  )
}

function LevelReplayed({
  code,
  level,
  cursor,
  onClose,
}: {
  code: StockCode
  level: OrderQueueLevel
  cursor: ReplayCursor
  onClose: () => void
}) {
  const date = cursor.day.date
  // The replay time the level is asked at, and the times its answer holds.
  const [askedAt, setAskedAt] = useState(() =>
    askedTime(cursor, cursor.state().at)
  )
  const [held, setHeld] = useState<Held>()
  const load = useCallback<OrderQueueLoad>(
    (asked, price) =>
      fetchOrderQueue(date, {
        code: asked,
        price,
        at: DateTime.makeUnsafe(askedAt),
      }).pipe(
        Effect.tap((answer) => Effect.sync(() => setHeld(heldOf(answer))))
      ),
    [date, askedAt]
  )
  // Moving the replay time out of the held times asks again.
  useEffect(
    () =>
      cursor.subscribe(() => {
        const at = askedTime(cursor, cursor.state().at)
        if (held === undefined || (at >= held.from && at < held.until)) return
        setHeld(undefined)
        setAskedAt(at)
      }),
    [cursor, held]
  )
  const replayAt = useReplay(cursor, ({ at }) => Math.floor(at / 1_000) * 1_000)
  return (
    <OrderQueuePanel
      code={code}
      level={level}
      load={load}
      onClose={onClose}
      replayAt={replayAt}
    />
  )
}
