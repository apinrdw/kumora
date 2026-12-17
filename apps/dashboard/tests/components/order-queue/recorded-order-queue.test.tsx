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
    answer: Deferred.Deferred<Option.Option<OrderQueueAnswer>>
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
        const answer = Deferred.makeUnsafe<Option.Option<OrderQueueAnswer>>()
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
      end: wib("16:35:00"),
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

// Gives the last ask its answer.
const settle = (answer: OrderQueueAnswer) =>
  act(async () => {
    await Effect.runPromise(
      Deferred.succeed(mocks.asked.at(-1)!.answer, Option.some(answer))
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
