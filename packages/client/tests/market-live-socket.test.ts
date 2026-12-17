// The viewer socket against a WebSocket the test plays the trading-day
// object on: which Select each snapshot answers, on one socket and across a
// drop.
import { assert, it } from "@effect/vitest"
import {
  decodeViewerUp,
  encodeViewerDown,
  StockCode,
  ViewerProtocolVersion,
  type ViewerDown,
  type ViewerUp,
} from "@workspace/relay"
import { DateTime, Effect, Layer, Stream, SubscriptionRef } from "effect"
import * as Socket from "effect/socket/Socket"
import { TestClock } from "effect/testing"

import { viewerMessages } from "@workspace/client"

const UNTR = StockCode.make("UNTR")
const BBCA = StockCode.make("BBCA")

const select = (
  selected: StockCode,
  watchlist: ReadonlyArray<StockCode>
): ViewerUp => ({
  _tag: "Select",
  protocolVersion: ViewerProtocolVersion,
  selected,
  watchlist,
})

const snapshot = (selected: StockCode): ViewerDown => ({
  _tag: "Snapshot",
  at: DateTime.makeUnsafe(0),
  selected,
  tape: [],
  candles: [],
  footprints: [],
  conditions: {
    phase: "session-1",
    relayOnline: true,
    feeds: { Stockbit: "live", Ajaib: "live" },
    gaps: [],
  },
})

const delta: ViewerDown = {
  _tag: "Delta",
  at: DateTime.makeUnsafe(0),
  tape: [],
  candles: [],
}

type Listener = (event: Socket.WebSocketEvent) => void

// The object's end of one WebSocket the page dialled.
const dial = () => {
  const listeners = new Map<string, Set<Listener>>()
  const tell = (type: string, event: Socket.WebSocketEvent) => {
    for (const listener of listeners.get(type) ?? []) listener(event)
  }
  const sent: Array<string> = []
  const socket = {
    readyState: 0,
    addEventListener: (type: string, listener: Listener) => {
      listeners.set(type, (listeners.get(type) ?? new Set()).add(listener))
    },
    removeEventListener: (type: string, listener: Listener) => {
      listeners.get(type)?.delete(listener)
    },
    close: () => {
      socket.readyState = 3
    },
    send: (data: string | Uint8Array) => {
      sent.push(String(data))
    },
  }
  return {
    socket,
    // The Selects the page sent, oldest first.
    sent: Effect.forEach(sent, (text) => decodeViewerUp(text)),
    open: Effect.sync(() => {
      socket.readyState = 1
      tell("open", {})
    }),
    send: (message: ViewerDown) =>
      Effect.map(encodeViewerDown(message), (data) =>
        tell("message", { data })
      ),
    drop: Effect.sync(() => {
      socket.readyState = 3
      tell("close", { code: 1006 })
    }),
  }
}

// A page listening with `selecting`, what it heard, and each WebSocket it
// dialled, oldest first.
const listen = Effect.fnUntraced(function* (selecting: ViewerUp) {
  const dialled: Array<ReturnType<typeof dial>> = []
  const selected = yield* SubscriptionRef.make(selecting)
  const heard: Array<unknown> = []
  yield* viewerMessages({ url: "ws://dashboard.test", select: selected }).pipe(
    Stream.runForEach((message) => Effect.sync(() => heard.push(message))),
    Effect.provide(
      Layer.succeed(Socket.WebSocketConstructor)(() => {
        const next = dial()
        dialled.push(next)
        return next.socket
      })
    ),
    Effect.forkScoped
  )
  yield* settle
  return { dialled, selected, heard }
})

// Lets the socket's fibers run.
const settle = TestClock.adjust("1 millis")

it.effect(
  "a snapshot carries the Select it answers, the socket's first marked, and a delta none",
  () =>
    Effect.gen(function* () {
      const first = select(UNTR, [UNTR])
      const second = select(UNTR, [UNTR, BBCA])
      const page = yield* listen(first)
      const object = page.dialled[0]!
      yield* object.open
      yield* settle
      // The watchlist grows before the first Select's answer arrives.
      yield* SubscriptionRef.set(page.selected, second)
      yield* settle
      assert.deepStrictEqual(yield* object.sent, [first, second])
      yield* object.send(snapshot(UNTR))
      yield* object.send(snapshot(UNTR))
      yield* object.send(delta)
      yield* settle
      assert.deepStrictEqual(page.heard, [
        {
          message: snapshot(UNTR),
          answered: { select: first, first: true },
        },
        {
          message: snapshot(UNTR),
          answered: { select: second, first: false },
        },
        { message: delta },
      ])
    })
)

it.effect(
  "after a drop a snapshot answers a Select of the new socket, never one the old socket left unanswered",
  () =>
    Effect.gen(function* () {
      const old = select(UNTR, [UNTR])
      const current = select(BBCA, [UNTR, BBCA])
      const page = yield* listen(old)
      yield* page.dialled[0]!.open
      yield* settle
      yield* SubscriptionRef.set(page.selected, current)
      yield* settle
      assert.deepStrictEqual(yield* page.dialled[0]!.sent, [old, current])
      // Neither was answered when the socket drops; the page dials again.
      yield* page.dialled[0]!.drop
      yield* TestClock.adjust("500 millis")
      const object = page.dialled[1]!
      yield* object.open
      yield* settle
      assert.deepStrictEqual(yield* object.sent, [current])
      yield* object.send(snapshot(BBCA))
      yield* settle
      assert.deepStrictEqual(page.heard, [
        {
          message: snapshot(BBCA),
          answered: { select: current, first: true },
        },
      ])
    })
)
