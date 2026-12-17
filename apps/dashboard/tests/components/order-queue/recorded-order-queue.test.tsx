// @vitest-environment happy-dom
// A recorded day's Order queue (spec apinrdw/kumora#988, ticket #993): every
// load asks at the replay time it starts at, and every answer is checked
// against the replay time it lands at.
import type * as Client from "@workspace/client"
import {
  OrderQueueCursor,
  StockCode,
  WibDate,
  type OrderQueueAnswer,
} from "@workspace/relay"
import { DateTime, Deferred, Effect, Option } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, expect, test, vi } from "vitest"

import {
  makeReplayCursor,
  type ReplayCursor,
} from "@/components/market-live/replay-cursor"
import { RecordedOrderQueue } from "@/components/order-queue/recorded-order-queue"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
// What happy-dom lacks of a popup's browser APIs.
HTMLElement.prototype.showPopover = function () {}
HTMLElement.prototype.hidePopover = function () {}
Element.prototype.getAnimations = () => []
Element.prototype.scrollIntoView = function () {}
Element.prototype.checkVisibility = () => true

// Each GET the day was asked, the price and replay time it asked at, with
// the answer the test gives it.
const mocks = vi.hoisted(() => ({
  asked: [] as Array<{
    price: number
    at: number
    answer: Deferred.Deferred<Option.Option<OrderQueueAnswer>, unknown>
  }>,
}))

vi.mock("@workspace/client", async (importOriginal) => {
  const actual = await importOriginal<typeof Client>()
  return {
    ...actual,
    fetchOrderQueue: (
      _date: WibDate,
      asked: { price: number; at: DateTime.Utc }
    ) =>
      Effect.suspend(() => {
        const answer = Deferred.makeUnsafe<
          Option.Option<OrderQueueAnswer>,
          unknown
        >()
        mocks.asked.push({
          price: asked.price,
          at: DateTime.toEpochMillis(asked.at),
          answer,
        })
        return Deferred.await(answer)
      }),
  }
})

const SINI = StockCode.make("SINI")
const wib = (time: string) => Date.parse(`2026-12-17T${time}+07:00`)
const CLOSE = wib("16:15:00")
// At the close, the day is asked at its end, so a level fetched after the
// close is read there.
const END_OF_DAY = CLOSE + 86_400_000

let root: Root | undefined
let cursor: ReplayCursor | undefined

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  cursor?.dispose()
  cursor = undefined
  mocks.asked.length = 0
  document.body.innerHTML = ""
})

// The level replayed from `at`, its cursor paused there.
const render = (at: number) => {
  cursor = Effect.runSync(
    makeReplayCursor({
      date: WibDate.make("2026-12-17"),
      start: wib("08:45:00"),
      close: CLOSE,
      bands: [],
    })
  )
  cursor.seek(at)
  const host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  const shown = cursor
  act(() =>
    root!.render(
      <RecordedOrderQueue
        code={SINI}
        level={{ side: "bid", price: 7_800 }}
        cursor={shown}
        onClose={() => {}}
      />
    )
  )
  return { host, cursor: shown }
}

// A snapshot of `price` fetched at `fetchedAt`, holding until `until`, the
// level's next one, or for the rest of the day.
const snapshot = (
  price: number,
  fetchedAt: number,
  until?: number
): OrderQueueAnswer => ({
  _tag: "Recorded",
  code: SINI,
  price,
  fetchedAt: DateTime.makeUnsafe(fetchedAt),
  ...(until === undefined ? {} : { until: DateTime.makeUnsafe(until) }),
  marketOpen: true,
  orders: [
    {
      orderNumber: OrderQueueCursor.make("20261217000001"),
      orderId: `${price}`,
      queue: 1,
      time: DateTime.makeUnsafe(fetchedAt - 60_000),
      side: "buy",
      price,
      status: "open",
      open: 10,
      lot: 10,
      board: "RG",
    },
  ],
})

// None recorded until `until`, the level's first snapshot.
const notRecorded = (until: number): OrderQueueAnswer => ({
  _tag: "NotRecorded",
  until: DateTime.makeUnsafe(until),
})

// Gives an ask its answer, or fails it: the last one, or the one at `index`.
const settle = (answer: OrderQueueAnswer | "fail", index = -1) =>
  act(async () => {
    const ask = mocks.asked.at(index)!.answer
    await Effect.runPromise(
      answer === "fail"
        ? Deferred.fail(ask, new Error("502 Bad Gateway"))
        : Deferred.succeed(ask, Option.some(answer))
    )
  })

const seek = (shown: ReplayCursor, at: number) => act(() => shown.seek(at))

const enterPrice = (host: HTMLElement, price: string) =>
  act(() => {
    const input = [...host.querySelectorAll("input")].find(
      (each) => each.labels?.[0]?.textContent === "Price"
    )!
    // The prototype's setter, so React sees the value change.
    Reflect.set(HTMLInputElement.prototype, "value", price, input)
    input.dispatchEvent(new Event("input", { bubbles: true }))
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
    )
  })

const askedTimes = () => mocks.asked.map(({ price, at }) => ({ price, at }))

test("moving inside the times a snapshot holds asks nothing; an edited price is asked at the replay time now", async () => {
  const { host, cursor: shown } = render(wib("09:00:00"))
  await settle(snapshot(7_800, wib("08:59:00"), wib("11:00:00")))
  seek(shown, wib("10:00:00"))
  expect(askedTimes()).toEqual([{ price: 7_800, at: wib("09:00:00") }])
  enterPrice(host, "7,825")
  expect(askedTimes()).toEqual([
    { price: 7_800, at: wib("09:00:00") },
    { price: 7_825, at: wib("10:00:00") },
  ])
})

test("an answer that lands after the replay time left the times it holds asks again at the replay time now", async () => {
  const { host, cursor: shown } = render(wib("09:00:00"))
  // Played to the close while the first ask was on its way.
  seek(shown, CLOSE)
  await settle(snapshot(7_800, wib("08:59:00"), wib("10:00:00")))
  expect(askedTimes()).toEqual([
    { price: 7_800, at: wib("09:00:00") },
    { price: 7_800, at: END_OF_DAY },
  ])
  await settle(snapshot(7_800, wib("16:20:00")))
  expect(host.textContent).toContain("fetched 16:20:00, after the close")
  expect(askedTimes()).toHaveLength(2)
})

// What the panel shows below its filters: the fetch time of the snapshot
// whose order is in the table, or the note in its place. Each snapshot's one
// order entered a minute before its fetch, and the header names that fetch.
const shownOf = (host: HTMLElement) => {
  const text = host.textContent
  const note = ["Loading…", "didn't load", "Not recorded"].filter((each) =>
    text.includes(each)
  )
  const fetched = /Recorded · fetched (\d\d:\d\d:\d\d)/.exec(text)?.[1]
  return {
    note,
    fetched,
    rows: host.querySelectorAll("tbody tr").length,
  }
}
const showing = (fetched: string) => ({ note: [], fetched, rows: 1 })
const noting = (note: string) => ({
  note: [note],
  fetched: undefined,
  rows: 0,
})

// The level's snapshots of the day, the replay times each holds for.
const EARLY = snapshot(7_800, wib("09:30:00"), wib("10:00:00"))
const LATE = snapshot(7_800, wib("10:00:00"), wib("11:00:00"))

const crossings = [
  {
    way: "a rewind",
    from: wib("10:30:00"),
    before: LATE,
    left: "10:00:00",
    to: wib("09:45:00"),
    after: EARLY,
    reached: "09:30:00",
  },
  {
    way: "a move forward",
    from: wib("09:45:00"),
    before: EARLY,
    left: "09:30:00",
    to: wib("10:30:00"),
    after: LATE,
    reached: "10:00:00",
  },
]

test.each(crossings)(
  "$way past a snapshot's times shows it no more, loading until the next answer lands",
  async ({ from, before, left, to, after, reached }) => {
    const { host, cursor: shown } = render(from)
    await settle(before)
    expect(shownOf(host)).toEqual(showing(left))
    seek(shown, to)
    expect(askedTimes().slice(1)).toEqual([{ price: 7_800, at: to }])
    expect(shownOf(host)).toEqual(noting("Loading…"))
    await settle(after)
    expect(shownOf(host)).toEqual(showing(reached))
    expect(askedTimes()).toHaveLength(2)
  }
)

test.each(crossings)(
  "$way past a snapshot's times whose next load fails says so, and Try again asks at the replay time now",
  async ({ from, before, to, after, reached }) => {
    const { host, cursor: shown } = render(from)
    await settle(before)
    seek(shown, to)
    expect(shownOf(host)).toEqual(noting("Loading…"))
    await settle("fail")
    expect(shownOf(host)).toEqual(noting("didn't load"))
    seek(shown, to + 60_000)
    act(() =>
      [...host.querySelectorAll("button")]
        .find((each) => each.textContent === "Try again")!
        .click()
    )
    expect(askedTimes().slice(2)).toEqual([{ price: 7_800, at: to + 60_000 }])
    await settle(after)
    expect(shownOf(host)).toEqual(showing(reached))
  }
)

test("a rewind before the level's first snapshot says Not recorded once answered, and forward again loads", async () => {
  const { host, cursor: shown } = render(wib("09:45:00"))
  await settle(EARLY)
  seek(shown, wib("09:00:00"))
  expect(shownOf(host)).toEqual(noting("Loading…"))
  await settle(notRecorded(wib("09:30:00")))
  expect(shownOf(host)).toEqual(noting("Not recorded"))
  seek(shown, wib("09:45:00"))
  expect(shownOf(host)).toEqual(noting("Loading…"))
  await settle(EARLY)
  expect(shownOf(host)).toEqual(showing("09:30:00"))
})

test("an answer for a replay time left while it loaded is never shown", async () => {
  const { host, cursor: shown } = render(wib("09:45:00"))
  await settle(EARLY)
  seek(shown, wib("10:30:00"))
  seek(shown, wib("09:50:00"))
  expect(shownOf(host)).toEqual(noting("Loading…"))
  await settle(LATE)
  expect(shownOf(host)).toEqual(noting("Loading…"))
  expect(askedTimes().at(-1)).toEqual({ price: 7_800, at: wib("09:50:00") })
  await settle(EARLY)
  expect(shownOf(host)).toEqual(showing("09:30:00"))
})

test("back at a price after a replay past its snapshot's times, the old snapshot isn't shown", async () => {
  const { host, cursor: shown } = render(wib("10:30:00"))
  await settle(LATE)
  enterPrice(host, "7,825")
  expect(shownOf(host)).toEqual(noting("Loading…"))
  // While the other price loads, no snapshot is held to check.
  seek(shown, wib("09:45:00"))
  enterPrice(host, "7,800")
  expect(askedTimes().at(-1)).toEqual({ price: 7_800, at: wib("09:45:00") })
  expect(shownOf(host)).toEqual(noting("Loading…"))
  await settle(EARLY)
  expect(shownOf(host)).toEqual(showing("09:30:00"))
})

test("an edited price's answer stays when the price before it answers late", async () => {
  const { host } = render(wib("09:45:00"))
  enterPrice(host, "7,825")
  await settle(snapshot(7_825, wib("09:40:00")), 1)
  expect(shownOf(host)).toEqual(showing("09:40:00"))
  await settle(EARLY, 0)
  expect(shownOf(host)).toEqual(showing("09:40:00"))
  expect(askedTimes()).toHaveLength(2)
})

test("a replay inside one snapshot's times keeps its rows on screen and asks nothing", async () => {
  const { host, cursor: shown } = render(wib("10:30:00"))
  await settle(LATE)
  const row = host.querySelector("tbody tr")
  for (const time of ["10:00:00", "10:59:59", "10:15:00", "10:00:01"]) {
    seek(shown, wib(time))
    expect(shownOf(host)).toEqual(showing("10:00:00"))
    // The same row, never taken down and drawn again.
    expect(host.querySelector("tbody tr")).toBe(row)
  }
  expect(askedTimes()).toHaveLength(1)
})

test("a snapshot fetched earlier in the replay time's own second isn't said to be after the close", async () => {
  const { host } = render(wib("10:00:00") + 700)
  await settle(snapshot(7_800, wib("10:00:00") + 500))
  expect(host.textContent).toContain(
    "fetched 10:00:00, under 1 min before the replay time"
  )
})
