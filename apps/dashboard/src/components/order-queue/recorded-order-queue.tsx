import { fetchOrderQueue } from "@workspace/client"
import type { OrderQueueAnswer } from "@workspace/relay"
import { DateTime, Effect, Option } from "effect"
import { useMemo, useSyncExternalStore } from "react"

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

// A level's loads on a recorded day, outside React. Each load asks at the
// replay time it starts at (a new level, an edited price, Try again), and
// only the latest one's answer is held. `load` is replaced by a new one, which
// the panel runs, dropping the answer it shows, when the replay time is
// outside the times the held answer holds: checked as the cursor moves and as
// each answer lands.
const makeReplayedLoads = (cursor: ReplayCursor) =>
  Effect.sync(() => {
    // The latest load's ask, and the times its answer holds once it lands.
    let latest: { held?: Held } = {}
    const listeners = new Set<() => void>()
    const recheck = () => {
      const { held } = latest
      const at = Effect.runSync(askedTime(cursor))
      if (held === undefined || (at >= held.from && at < held.until)) return
      latest = {}
      load = makeLoad()
      for (const listener of listeners) listener()
    }
    const makeLoad = (): OrderQueueLoad => (code, price) =>
      Effect.suspend(() => {
        const ask: { held?: Held } = {}
        latest = ask
        return askedTime(cursor).pipe(
          Effect.flatMap((at) =>
            fetchOrderQueue(cursor.day.date, {
              code,
              price,
              at: DateTime.makeUnsafe(at),
            })
          ),
          Effect.tap((answer) =>
            Effect.flatMap(heldOf(answer), (held) =>
              Effect.sync(() => {
                ask.held = held
                if (latest === ask) recheck()
              })
            )
          )
        )
      })
    let load = makeLoad()
    return {
      load: () => load,
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        const off = cursor.subscribe(recheck)
        return () => {
          off()
          listeners.delete(listener)
        }
      },
    }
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
  const loads = useMemo(
    () => Effect.runSync(makeReplayedLoads(cursor)),
    [cursor]
  )
  const load = useSyncExternalStore(loads.subscribe, loads.load, loads.load)
  // Up to the next whole second, so a snapshot fetched earlier in this one
  // doesn't read as fetched after it.
  const replayAt = useReplay(cursor, ({ at }) => Math.ceil(at / 1_000) * 1_000)
  return <OrderQueuePanel {...panel} load={load} replayAt={replayAt} />
}
