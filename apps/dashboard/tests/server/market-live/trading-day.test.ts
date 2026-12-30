// Seam (a) of spec apinrdw/kumora#138: the trading-day Durable Object's
// interface. Recorded Ajaib envelopes go in through the ingest socket, time
// moves only by TestClock, and the test reads what viewers and the relay
// receive.
import { assert, describe, it } from "@effect/vitest"
import {
  INGEST_TOKEN_MESSAGE_LIMIT,
  IngestCloseCode,
  IngestProtocolVersion,
  StockCode,
  TradeNumber,
  STANDOUTS_PER_LEVEL,
  VIEWER_MESSAGE_LIMIT,
  ViewerCloseCode,
  ViewerProtocolVersion,
  WibDate,
  decodeViewerDown,
  encodeIngestUp,
  encodeViewerUp,
  sealInstant,
  type Candle,
  type RunningTrade,
  type ViewerDown,
} from "@workspace/relay"
import { WorkerEnv } from "@workspace/server"
import {
  Clock,
  DateTime,
  Effect,
  Exit,
  Layer,
  Logger,
  References,
  Scope,
} from "effect"
import { TestClock } from "effect/testing"

import {
  makeTradingDay,
  type Peer,
  type PeerState,
} from "@/server/market-live/trading-day"

import recorded from "./fixtures/ajaib-trades-2026-11-09.json"
import recordedIhsg from "./fixtures/stockbit-ihsg-liveprice.json"
import recordedStockbit from "./fixtures/stockbit-trades-2026-11-09.json"
import {
  doubleField,
  messageField,
  runningTradeBatch,
  stockbitCopyOf,
  stringField,
  varintField,
  type StockbitRow,
} from "./protobuf"
import { ajaibBefore, stockbitBefore } from "./lagged"
import type { Sql } from "@/server/market-live/day-store"
import { memorySql } from "./sql"
import { everySplit } from "../../interleaved"
import { AccountId, SessionId } from "@/server/market-live/routes"

const TOKEN = "e2e-ingest-token"
const DAY = WibDate.make("2026-11-09")

class FakeSocket implements Peer {
  open = Effect.succeed(true)
  readonly sent: Array<string> = []
  closedWith: number | undefined
  // A viewer's session end, as the object reads it from the socket's tags.
  sessionEnd?: Effect.Effect<number | undefined>
  // When an ingest socket was accepted, as the object reads it from the
  // socket's tags.
  accepted?: Effect.Effect<number | undefined>
  // A viewer's codes, as the object keeps them in its storage.
  setWatching?: (codes: ReadonlyArray<StockCode>) => Effect.Effect<void>
  private current: PeerState = "new"
  send = (text: string) => Effect.sync(() => void this.sent.push(text))
  close = (code: number) =>
    Effect.sync(() => {
      this.closedWith = code
    })
  state = Effect.sync(() => this.current)
  setState = (state: PeerState) =>
    Effect.sync(() => {
      this.current = state
    })
  // Every viewer message received so far, decoded.
  received = Effect.suspend(() =>
    Effect.forEach(this.sent, (text) => decodeViewerDown(text))
  )
}

const env = Layer.succeed(WorkerEnv)(
  // Only the binding the object reads.
  { INGEST_TOKEN: TOKEN } as unknown as WorkerEnv["Service"]
)

// The account and session a viewer socket was tagged with at upgrade, and
// the session's end; one without an end never expires.
interface SignedIn {
  readonly userId: string
  readonly sessionId: string
  readonly sessionEnd?: DateTime.Utc
}

const AYU: SignedIn = { userId: "ayu", sessionId: "ayu-laptop" }

// The sessions an account still holds, as the session delete hook sends them.
const heldSessions = (userId: string, sessionIds: ReadonlyArray<string>) => ({
  userId: AccountId.make(userId),
  sessionIds: sessionIds.map((id) => SessionId.make(id)),
})

// `woken`: an ingest socket the object already holds when the day is made,
// as one woken from hibernation does. `sql`: the storage an earlier object
// left, for a restart.
const tradingDay = Effect.fnUntraced(function* (
  woken?: FakeSocket,
  sql = memorySql()
) {
  const viewers: Array<FakeSocket> = []
  const relays: Array<FakeSocket> = woken === undefined ? [] : [woken]
  const alarms: Array<DateTime.Utc> = []
  const signedIn = new Map<FakeSocket, SignedIn>()
  const scope = yield* Scope.make()
  const day = yield* makeTradingDay({
    sql,
    date: DAY,
    viewers: Effect.sync(() => viewers),
    ingests: Effect.sync(() => relays),
    setAlarm: (at) => Effect.sync(() => void alarms.push(at)),
    viewersOf: (userId) =>
      Effect.sync(() =>
        viewers.flatMap((peer) => {
          const held = signedIn.get(peer)
          return held?.userId === userId
            ? [{ peer, sessionId: SessionId.make(held.sessionId) }]
            : []
        })
      ),
  }).pipe(Scope.provide(scope))
  const ingest = Effect.fnUntraced(function* (
    socket: FakeSocket,
    text: string
  ) {
    return yield* day.ingestMessage(socket, text).pipe(Effect.provide(env))
  })
  // An ingest socket the object accepted now, its token still to come.
  const open = Effect.fnUntraced(function* () {
    const socket = new FakeSocket()
    socket.accepted = Effect.succeed(yield* Clock.currentTimeMillis)
    relays.push(socket)
    yield* day.ingestOpened
    return socket
  })
  // The Durable Object's alarm firing.
  const alarm = day.alarm.pipe(Effect.provide(env))
  const viewer = Effect.fnUntraced(function* (as: SignedIn = AYU) {
    const socket = new FakeSocket()
    if (as.sessionEnd !== undefined)
      socket.sessionEnd = Effect.succeed(DateTime.toEpochMillis(as.sessionEnd))
    viewers.push(socket)
    signedIn.set(socket, as)
    return socket
  })
  const select = (socket: FakeSocket, selected = "BBCA") =>
    encodeViewerUp({
      _tag: "Select",
      protocolVersion: ViewerProtocolVersion,
      selected: StockCode.make(selected),
      watchlist: [],
    }).pipe(Effect.flatMap((text) => day.viewerMessage(socket, text)))
  return { day, ingest, viewer, select, open, relays, alarms, alarm, viewers }
})

const token = (value: string) =>
  encodeIngestUp({
    _tag: "Token",
    protocolVersion: IngestProtocolVersion,
    token: value,
  })

const ajaib = (frames: ReadonlyArray<string>, connection: "A" | "B" = "A") =>
  encodeIngestUp({
    _tag: "Frames",
    protocolVersion: IngestProtocolVersion,
    feed: "Ajaib",
    stream: "trade",
    connection,
    receivedAt: DateTime.makeUnsafe("2026-11-09T02:00:01.000Z"),
    frames,
  })

// Stockbit's copy of the trades in Ajaib's `frames`.
const copied = (frames: ReadonlyArray<string>, connection: "A" | "B") =>
  encodeIngestUp({
    _tag: "Frames",
    protocolVersion: IngestProtocolVersion,
    feed: "Stockbit",
    connection,
    receivedAt: DateTime.makeUnsafe("2026-11-09T02:00:01.000Z"),
    frames: [stockbitCopyOf(frames)],
  })

// A relay that sent the right token.
const relay = Effect.fnUntraced(function* (
  ingest: (socket: FakeSocket, text: string) => Effect.Effect<void, unknown>
) {
  const socket = new FakeSocket()
  yield* ingest(socket, yield* token(TOKEN))
  return socket
})

const tapeOf = (message: Pick<ViewerDown, "tape">) =>
  message.tape.map((trade) => trade.tradeNumber)

describe("the ingest socket", () => {
  it.effect("a wrong token closes it with 4403, before any frame counts", () =>
    Effect.gen(function* () {
      const { ingest, viewer, select } = yield* tradingDay()
      const socket = new FakeSocket()
      yield* ingest(socket, yield* token("not the token"))
      assert.strictEqual(socket.closedWith, IngestCloseCode.RejectedToken)

      const early = new FakeSocket()
      yield* ingest(early, yield* ajaib(recorded.session1))
      assert.strictEqual(early.closedWith, IngestCloseCode.RejectedToken)

      const page = yield* viewer()
      yield* select(page)
      const [snapshot] = yield* page.received
      assert.deepStrictEqual(snapshot?.tape, [])
    })
  )

  it.effect(
    "a first message past the token limit closes it with 4403 unread; the token at the limit is taken, and the frames after it",
    () =>
      Effect.gen(function* () {
        const { ingest, viewer, select } = yield* tradingDay()
        // The right token, padded with the whitespace JSON allows, to the
        // limit and one past it.
        const tokenText = yield* token(TOKEN)
        const padded = (length: number) =>
          `${tokenText.slice(0, -1)}${" ".repeat(length - tokenText.length)}}`
        const over = new FakeSocket()
        yield* ingest(over, padded(INGEST_TOKEN_MESSAGE_LIMIT + 1))
        assert.strictEqual(over.closedWith, IngestCloseCode.RejectedToken)
        // Not JSON at all: refused by its length, before any parse.
        const garbage = new FakeSocket()
        yield* ingest(garbage, "x".repeat(INGEST_TOKEN_MESSAGE_LIMIT + 1))
        assert.strictEqual(garbage.closedWith, IngestCloseCode.RejectedToken)

        const socket = new FakeSocket()
        yield* ingest(socket, padded(INGEST_TOKEN_MESSAGE_LIMIT))
        assert.strictEqual(socket.closedWith, undefined)
        assert.strictEqual(yield* socket.state, "ready")
        const frames = yield* ajaib(recorded.session1)
        assert.isAbove(frames.length, INGEST_TOKEN_MESSAGE_LIMIT)
        yield* ingest(socket, frames)
        yield* TestClock.adjust("5 seconds")
        const page = yield* viewer()
        yield* select(page)
        const [snapshot] = yield* page.received
        assert.strictEqual(snapshot?.tape.length, recorded.session1.length)
      })
  )

  it.effect("an envelope of another protocol version closes it with 4426", () =>
    Effect.gen(function* () {
      const { ingest } = yield* tradingDay()
      const socket = yield* relay(ingest)
      yield* ingest(
        socket,
        JSON.stringify({ _tag: "Token", protocolVersion: 99, token: TOKEN })
      )
      assert.strictEqual(socket.closedWith, IngestCloseCode.VersionMismatch)
    })
  )

  it.effect(
    "a malformed first message closes it with 4403: not JSON, or a Token without its token; another version's first message still closes with 4426",
    () =>
      Effect.gen(function* () {
        const { ingest } = yield* tradingDay()
        const notJson = new FakeSocket()
        yield* ingest(notJson, "{not json")
        assert.strictEqual(notJson.closedWith, IngestCloseCode.RejectedToken)
        const tokenless = new FakeSocket()
        yield* ingest(
          tokenless,
          JSON.stringify({
            _tag: "Token",
            protocolVersion: IngestProtocolVersion,
          })
        )
        assert.strictEqual(tokenless.closedWith, IngestCloseCode.RejectedToken)
        assert.strictEqual(yield* tokenless.state, "new")
        const otherVersion = new FakeSocket()
        yield* ingest(
          otherVersion,
          JSON.stringify({ _tag: "Token", protocolVersion: 99, token: TOKEN })
        )
        assert.strictEqual(
          otherVersion.closedWith,
          IngestCloseCode.VersionMismatch
        )
      })
  )
})

// The epoch ms the alarm was last set for.
const lastAlarm = (alarms: ReadonlyArray<DateTime.Utc>) =>
  DateTime.toEpochMillis(alarms[alarms.length - 1]!)

describe("the ingest socket's token deadline", () => {
  const start = DateTime.makeUnsafe("2026-11-09T02:00:00.000Z")
  const at = (seconds: number) =>
    DateTime.toEpochMillis(DateTime.add(start, { seconds }))

  it.effect(
    "a socket silent for 10 s is closed with 4408 at the alarm, which is armed a deadline on while one has time, then for the seal",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(DateTime.toEpochMillis(start))
        const { ingest, open, alarms, alarm } = yield* tradingDay()
        // The seal's, set when the day was made.
        assert.lengthOf(alarms, 1)
        const silent = yield* open()
        assert.strictEqual(lastAlarm(alarms), at(10))

        yield* TestClock.adjust("5 seconds")
        const later = yield* open()
        const ready = yield* open()
        yield* ingest(ready, yield* token(TOKEN))
        // No wake earlier than the one armed.
        assert.lengthOf(alarms, 2)

        yield* TestClock.adjust("5 seconds")
        yield* alarm
        assert.strictEqual(silent.closedWith, IngestCloseCode.TokenOverdue)
        assert.isUndefined(later.closedWith)
        assert.isUndefined(ready.closedWith)
        assert.strictEqual(lastAlarm(alarms), at(20))

        yield* TestClock.adjust("10 seconds")
        yield* alarm
        assert.strictEqual(later.closedWith, IngestCloseCode.TokenOverdue)
        assert.isUndefined(ready.closedWith)
        assert.strictEqual(
          lastAlarm(alarms),
          DateTime.toEpochMillis(yield* sealInstant(DAY))
        )
      })
  )

  it.effect(
    "a socket without a token and no accept instant is closed at the next alarm, and at the day's start",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(DateTime.toEpochMillis(start))
        const { relays, alarm } = yield* tradingDay()
        const untimed = new FakeSocket()
        relays.push(untimed)
        yield* alarm
        assert.strictEqual(untimed.closedWith, IngestCloseCode.TokenOverdue)

        const held = new FakeSocket()
        const woken = yield* tradingDay(held)
        assert.strictEqual(held.closedWith, IngestCloseCode.TokenOverdue)
        assert.lengthOf(woken.alarms, 1)
      })
  )
})

describe("the viewer socket", () => {
  it.effect("a Select of another protocol version closes it with 4426", () =>
    Effect.gen(function* () {
      const { viewer, day } = yield* tradingDay()
      const page = yield* viewer()
      const text = JSON.stringify({
        _tag: "Select",
        protocolVersion: ViewerProtocolVersion + 1,
        selected: "BBCA",
        watchlist: [],
      })
      yield* day.viewerMessage(page, text)
      assert.strictEqual(page.closedWith, ViewerCloseCode.NewVersion)
      assert.lengthOf(page.sent, 0)
    })
  )

  it.effect(
    "the largest Select is served, at the message limit too; a message past the limit closes it with 1011 unread",
    () =>
      Effect.gen(function* () {
        const { viewer, day } = yield* tradingDay()
        const longest = Array.from({ length: 10_000 }, (_, index) =>
          StockCode.make(`TN.W${String(index).padStart(12, "0")}`)
        )
        const largest = yield* encodeViewerUp({
          _tag: "Select",
          protocolVersion: ViewerProtocolVersion,
          selected: longest[0]!,
          watchlist: longest,
        })
        assert.isAtMost(largest.length, VIEWER_MESSAGE_LIMIT)
        const page = yield* viewer()
        yield* day.viewerMessage(page, largest)
        const [snapshot] = yield* page.received
        assert.strictEqual(
          snapshot?._tag === "Snapshot" && snapshot.selected,
          longest[0]
        )
        // The largest Select, padded with the whitespace JSON allows, to the
        // limit and one past it.
        const padded = (length: number) =>
          `${largest.slice(0, -1)}${" ".repeat(length - largest.length)}}`
        const atLimit = yield* viewer()
        yield* day.viewerMessage(atLimit, padded(VIEWER_MESSAGE_LIMIT))
        assert.isUndefined(atLimit.closedWith)
        assert.lengthOf(yield* atLimit.received, 1)
        const over = yield* viewer()
        yield* day.viewerMessage(over, padded(VIEWER_MESSAGE_LIMIT + 1))
        assert.strictEqual(over.closedWith, ViewerCloseCode.SelectNotServed)
        assert.lengthOf(over.sent, 0)
        // Not JSON at all: refused by its length, before any parse, so it
        // doesn't fail as a Select the object couldn't serve.
        const garbage = yield* viewer()
        const exit = yield* Effect.exit(
          day.viewerMessage(garbage, "x".repeat(VIEWER_MESSAGE_LIMIT + 1))
        )
        assert.isTrue(Exit.isSuccess(exit))
        assert.strictEqual(garbage.closedWith, ViewerCloseCode.SelectNotServed)
        assert.lengthOf(garbage.sent, 0)
      })
  )

  it.effect("a snapshot names the code its Select selected", () =>
    Effect.gen(function* () {
      const { viewer, select } = yield* tradingDay()
      const page = yield* viewer()
      yield* select(page, "BBRI")
      const [snapshot] = yield* page.received
      assert.strictEqual(
        snapshot?._tag === "Snapshot" && snapshot.selected,
        StockCode.make("BBRI")
      )
    })
  )

  it.effect(
    "a Select whose codes couldn't be kept closes it with 1011, so the page reconnects",
    () =>
      Effect.gen(function* () {
        const { viewer, select } = yield* tradingDay()
        const page = yield* viewer()
        // The object's storage refusing the write.
        page.setWatching = () => Effect.die(new Error("Storage write failed"))
        const exit = yield* Effect.exit(select(page))
        assert.isTrue(Exit.isFailure(exit))
        assert.strictEqual(page.closedWith, ViewerCloseCode.SelectNotServed)
      })
  )
})

describe("a ban, revoke or delete", () => {
  it.effect(
    "closes the user's viewer sockets on every session it no longer holds with 4401",
    () =>
      Effect.gen(function* () {
        const { viewer, select, day } = yield* tradingDay()
        const laptop = yield* viewer(AYU)
        const phone = yield* viewer({ userId: "ayu", sessionId: "ayu-phone" })
        const other = yield* viewer({ userId: "budi", sessionId: "budi-1" })
        yield* Effect.forEach([laptop, phone, other], (socket) =>
          select(socket)
        )

        yield* day.endSessions(heldSessions("ayu", ["ayu-laptop"]))
        assert.strictEqual(phone.closedWith, ViewerCloseCode.SignInRequired)
        assert.isUndefined(laptop.closedWith)
        assert.isUndefined(other.closedWith)

        yield* day.endSessions(heldSessions("ayu", []))
        assert.strictEqual(laptop.closedWith, ViewerCloseCode.SignInRequired)
        assert.isUndefined(other.closedWith)
      })
  )
})

describe("a session's end", () => {
  const start = DateTime.makeUnsafe("2026-11-09T02:00:00.000Z")
  const expiring: SignedIn = {
    userId: "ayu",
    sessionId: "ayu-hour",
    sessionEnd: DateTime.add(start, { hours: 1 }),
  }

  it.effect(
    "a viewer whose session ended is closed with 4401 at its next delta, and sent nothing more",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(DateTime.toEpochMillis(start))
        const { ingest, viewer, select } = yield* tradingDay()
        const page = yield* viewer(expiring)
        const other = yield* viewer(AYU)
        yield* select(page)
        yield* select(other)
        const socket = yield* relay(ingest)
        yield* ingest(socket, yield* ajaib(recorded.session1.slice(0, 10)))
        yield* TestClock.adjust("250 millis")
        assert.lengthOf(page.sent, 2)
        assert.isUndefined(page.closedWith)

        // The market conditions change over the hour; those deltas still go
        // to both.
        yield* TestClock.adjust("1 hour")
        assert.isUndefined(page.closedWith)
        const sent = page.sent.length
        const otherSent = other.sent.length
        yield* ingest(socket, yield* ajaib(recorded.session1.slice(10, 20)))
        yield* TestClock.adjust("250 millis")
        assert.strictEqual(page.closedWith, ViewerCloseCode.SignInRequired)
        assert.lengthOf(page.sent, sent)
        assert.isUndefined(other.closedWith)
        assert.lengthOf(other.sent, otherSent + 1)
      })
  )

  it.effect(
    "a Select on an ended session is answered with 4401, not a snapshot",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(
          DateTime.toEpochMillis(DateTime.add(start, { hours: 1 }))
        )
        const { viewer, select } = yield* tradingDay()
        const page = yield* viewer(expiring)
        yield* select(page)
        assert.strictEqual(page.closedWith, ViewerCloseCode.SignInRequired)
        assert.lengthOf(page.sent, 0)
      })
  )
})

describe("the day's end", () => {
  // 23:59:59.900 WIB on the object's day.
  const beforeMidnight = DateTime.makeUnsafe("2026-11-09T16:59:59.900Z")

  it.effect(
    "a viewer is closed with 1001 at its next delta once the clock's date passed the day, and sent nothing more",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(DateTime.toEpochMillis(beforeMidnight))
        const { ingest, viewer, select } = yield* tradingDay()
        const page = yield* viewer()
        yield* select(page)
        assert.lengthOf(page.sent, 1)
        const socket = yield* relay(ingest)
        yield* ingest(socket, yield* ajaib(recorded.session1.slice(0, 10)))
        // The delta falls past midnight.
        yield* TestClock.adjust("250 millis")
        assert.strictEqual(page.closedWith, ViewerCloseCode.DayEnded)
        assert.lengthOf(page.sent, 1)
      })
  )

  it.effect(
    "a Select once the clock's date passed the day is answered with 1001, not a snapshot",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(
          DateTime.toEpochMillis(DateTime.add(beforeMidnight, { seconds: 1 }))
        )
        const { viewer, select } = yield* tradingDay()
        const page = yield* viewer()
        yield* select(page)
        assert.strictEqual(page.closedWith, ViewerCloseCode.DayEnded)
        assert.lengthOf(page.sent, 0)
      })
  )
})

describe("the conditions check off-hours", () => {
  const wib = (time: string) => DateTime.makeUnsafe(`2026-11-09T${time}+07:00`)
  const midnight = DateTime.makeUnsafe("2026-11-10T00:00:00+07:00")
  // When the stored conditions wake is due, none while the check runs.
  const conditionsWake = (sql: Sql) => {
    const [row] = sql.exec(
      "SELECT value FROM facts WHERE key = 'conditions-wake'"
    )
    return row === undefined
      ? undefined
      : DateTime.makeUnsafe(Number(row["value"]))
  }
  const deltasOf = (page: FakeSocket) =>
    Effect.map(page.received, (received) =>
      received.flatMap((message) => (message._tag === "Delta" ? [message] : []))
    )

  it.effect(
    "a viewer after Streaming hours stops the check at its first, its wake set for midnight",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        yield* TestClock.setTime(DateTime.toEpochMillis(wib("17:30:00")))
        const { viewer, select } = yield* tradingDay(undefined, sql)
        const page = yield* viewer()
        yield* select(page)
        assert.isUndefined(conditionsWake(sql))
        // The first check sends the conditions; nothing turns after it.
        yield* TestClock.adjust("1 second")
        yield* TestClock.adjust("250 millis")
        assert.deepStrictEqual(conditionsWake(sql), midnight)
        const sent = (yield* deltasOf(page)).length
        yield* TestClock.adjust("1 hour")
        assert.lengthOf(yield* deltasOf(page), sent)
      })
  )

  it.effect(
    "a viewer before 08:40 gets the 08:45 pre-opening from the alarm, through a restart of the object",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        yield* TestClock.setTime(DateTime.toEpochMillis(wib("07:00:00")))
        const before = yield* tradingDay(undefined, sql)
        const page = yield* before.viewer()
        yield* before.select(page)
        yield* TestClock.adjust("1 second")
        assert.deepStrictEqual(conditionsWake(sql), wib("08:40:00"))
        assert.isTrue(
          before.alarms.some((at) => DateTime.Equivalence(at, wib("08:40:00")))
        )

        // Hibernated and evicted, the object starts again at its alarm.
        const after = yield* tradingDay(undefined, sql)
        after.viewers.push(page)
        yield* TestClock.setTime(DateTime.toEpochMillis(wib("08:40:00")))
        yield* after.alarm
        assert.isUndefined(conditionsWake(sql))
        yield* TestClock.adjust("5 minutes")
        yield* TestClock.adjust("1 second")
        const phases = (yield* deltasOf(page)).map(
          (delta) => delta.conditions?.phase
        )
        assert.include(phases, "pre-opening")
      })
  )

  it.effect(
    "a check running at 16:35 stops, its wake set for midnight; the relay going offline still reaches the viewer",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        yield* TestClock.setTime(DateTime.toEpochMillis(wib("16:34:58.500")))
        const { ingest, viewer, select, day } = yield* tradingDay(
          undefined,
          sql
        )
        const socket = yield* relay(ingest)
        const page = yield* viewer()
        yield* select(page)
        yield* TestClock.adjust("1 second")
        assert.isUndefined(conditionsWake(sql))
        yield* TestClock.adjust("1 second")
        assert.deepStrictEqual(conditionsWake(sql), midnight)

        const sent = (yield* deltasOf(page)).length
        yield* day.ingestClosed(socket).pipe(Effect.provide(env))
        yield* TestClock.adjust("250 millis")
        const deltas = yield* deltasOf(page)
        assert.lengthOf(deltas, sent + 1)
        assert.isFalse(deltas.at(-1)?.conditions?.relayOnline)
      })
  )
})

describe("running trades", () => {
  it.effect(
    "a viewer's snapshot holds the trades so far, ordered by trade number",
    () =>
      Effect.gen(function* () {
        const { ingest, viewer, select } = yield* tradingDay()
        const socket = yield* relay(ingest)
        yield* ingest(socket, yield* ajaib(recorded.session1))
        yield* TestClock.adjust("5 seconds")

        const page = yield* viewer()
        yield* select(page)
        const [snapshot] = yield* page.received
        assert.strictEqual(snapshot?._tag, "Snapshot")
        const numbers = tapeOf(snapshot!)
        assert.lengthOf(numbers, 60)
        // Ajaib sent 22266 fifteenth and 22269 before 22268; the tape orders
        // them.
        assert.deepStrictEqual(numbers.slice(0, 5), [
          "22265",
          "22266",
          "22267",
          "22268",
          "22269",
        ])
        const first = snapshot!.tape[0]!
        assert.deepStrictEqual(
          {
            code: first.code,
            price: first.price,
            lots: first.lots,
            board: first.board,
            feeds: first.feeds,
            time: DateTime.formatIso(first.time),
          },
          {
            code: StockCode.make("BREN"),
            price: 2130,
            lots: 17,
            board: "RG",
            feeds: ["Ajaib"],
            time: "2026-11-09T02:00:00.000Z",
          }
        )
      })
  )

  it.effect("the snapshot is the 200 newest trades", () =>
    Effect.gen(function* () {
      const { ingest, viewer, select } = yield* tradingDay()
      const socket = yield* relay(ingest)
      const template = JSON.parse(recorded.session1[0]!)
      const frames = Array.from({ length: 250 }, (_, i) =>
        JSON.stringify({
          ...template,
          tradeNum: `20261109${String(30_000 + i).padStart(10, "0")}`,
        })
      )
      yield* ingest(socket, yield* ajaib(frames))
      yield* TestClock.adjust("5 seconds")
      const page = yield* viewer()
      yield* select(page)
      const [snapshot] = yield* page.received
      const numbers = tapeOf(snapshot!)
      assert.lengthOf(numbers, 200)
      assert.strictEqual(numbers[0], "30050")
      assert.strictEqual(numbers.at(-1), "30249")
    })
  )

  it.effect(
    "deltas arrive every 250 ms, once per trade across connections A and B",
    () =>
      Effect.gen(function* () {
        const { ingest, viewer, select } = yield* tradingDay()
        const page = yield* viewer()
        const idle = yield* viewer()
        yield* select(page)
        const socket = yield* relay(ingest)
        yield* ingest(
          socket,
          yield* copied(recorded.session1.slice(0, 10), "A")
        )
        yield* ingest(
          socket,
          yield* copied(recorded.session1.slice(0, 10), "B")
        )

        yield* TestClock.adjust("249 millis")
        assert.lengthOf(yield* page.received, 1)
        yield* TestClock.adjust("1 millis")
        const [, delta] = yield* page.received
        assert.strictEqual(delta?._tag, "Delta")
        assert.lengthOf(tapeOf(delta!), 10)
        assert.deepStrictEqual(tapeOf(delta!).slice(0, 3), [
          "22265",
          "22268",
          "22269",
        ])
        // A socket that never sent Select gets no deltas.
        assert.lengthOf(idle.sent, 0)

        yield* ingest(
          socket,
          yield* copied(recorded.session1.slice(5, 15), "A")
        )
        yield* TestClock.adjust("250 millis")
        // Only the five not sent before, 22266 below trades already shown.
        const [, , next] = yield* page.received
        assert.deepStrictEqual(tapeOf(next!), [
          "22266",
          "22267",
          "22279",
          "22281",
          "22285",
        ])
      })
  )

  it.effect(
    "the 08:58 opening match has no side, whatever Ajaib's type says",
    () =>
      Effect.gen(function* () {
        const { ingest, viewer, select } = yield* tradingDay()
        const socket = yield* relay(ingest)
        yield* ingest(
          socket,
          yield* ajaib([...recorded.openingMatch, ...recorded.session1])
        )
        yield* TestClock.adjust("5 seconds")
        const page = yield* viewer()
        yield* select(page)
        const [snapshot] = yield* page.received
        const sides = (minute: string) =>
          new Set(
            snapshot!.tape
              .filter((trade) =>
                DateTime.formatIso(trade.time).startsWith(minute)
              )
              .map((trade) => trade.side)
          )
        assert.deepStrictEqual(sides("2026-11-09T01:58"), new Set(["none"]))
        assert.deepStrictEqual(
          sides("2026-11-09T02:00"),
          new Set(["buy", "sell"])
        )
      })
  )

  it.effect("a frame from another trading day is not on this day's tape", () =>
    Effect.gen(function* () {
      const { ingest, viewer, select } = yield* tradingDay()
      const socket = yield* relay(ingest)
      const yesterday = JSON.stringify({
        ...JSON.parse(recorded.session1[0]!),
        tradeNum: "202611060000022265",
      })
      yield* ingest(socket, yield* ajaib([yesterday]))
      const page = yield* viewer()
      yield* select(page)
      const [snapshot] = yield* page.received
      assert.deepStrictEqual(snapshot?.tape, [])
    })
  )
})

// Stockbit's running trades as the 2026-11-09 probe decoded them. The probe
// kept no raw bytes, so `stockbit` encodes the rows back into
// `running_trade_batch` frames.
const stockbitRecorded: {
  readonly openingMatch: ReadonlyArray<StockbitRow>
  readonly session1: ReadonlyArray<StockbitRow>
  readonly boards: ReadonlyArray<StockbitRow>
  readonly ajaibTwins: {
    readonly openingMatch: ReadonlyArray<string>
    readonly tn: ReadonlyArray<string>
  }
} = recordedStockbit

const stockbit = (rows: ReadonlyArray<StockbitRow>, connection: "A" | "B") =>
  encodeIngestUp({
    _tag: "Frames",
    protocolVersion: IngestProtocolVersion,
    feed: "Stockbit",
    connection,
    receivedAt: DateTime.makeUnsafe("2026-11-09T02:00:01.000Z"),
    frames: [runningTradeBatch(rows)],
  })

const snapshotOf = Effect.fnUntraced(function* (
  select: (socket: FakeSocket) => Effect.Effect<void, unknown>,
  viewer: () => Effect.Effect<FakeSocket>
) {
  const page = yield* viewer()
  yield* select(page)
  const [snapshot] = yield* page.received
  return snapshot!.tape
})

const byNumber = (tape: ReadonlyArray<RunningTrade>, tradeNumber: string) =>
  tape.find((trade) => trade.tradeNumber === tradeNumber)!

// Five trades overlap as a whole batch does: each trade adds the same
// operations to split the callback at, and each split builds a day.
const OVERLAPPED = stockbitRecorded.session1.slice(0, 5)

describe("the merged tape under overlapping ingest callbacks", () => {
  it.effect(
    "a batch delivered by both connections, one callback yielding mid-way, leaves each trade on it once, in order",
    () =>
      Effect.gen(function* () {
        const operations = yield* everySplit({
          setup: Effect.gen(function* () {
            const { ingest, viewer, select } = yield* tradingDay()
            const socket = yield* relay(ingest)
            const batch = (connection: "A" | "B") =>
              Effect.flatMap(stockbit(OVERLAPPED, connection), (text) =>
                ingest(socket, text)
              )
            return { batch, viewer, select }
          }),
          first: ({ batch }) => batch("A"),
          second: ({ batch }) => batch("B"),
          check: ({ select, viewer }, at) =>
            Effect.gen(function* () {
              const tape = yield* snapshotOf(select, viewer)
              const numbers = tape.map((trade) => trade.tradeNumber)
              assert.deepStrictEqual(
                numbers,
                [...new Set(numbers)].sort((a, b) => Number(a) - Number(b)),
                `connection A's callback yielded at operation ${at}`
              )
              assert.lengthOf(
                numbers,
                5,
                `connection A's callback yielded at operation ${at}`
              )
            }),
        })
        assert.isAbove(operations, 0)
      }),
    30_000
  )
})

describe("the merged tape", () => {
  it.effect(
    "a trade from both sites on connections A and B is on it once, with Stockbit's fields",
    () =>
      Effect.gen(function* () {
        const { ingest, viewer, select } = yield* tradingDay()
        const socket = yield* relay(ingest)
        for (const connection of ["A", "B"] as const) {
          yield* ingest(socket, yield* ajaib(recorded.session1, connection))
          yield* ingest(
            socket,
            yield* stockbit(stockbitRecorded.session1, connection)
          )
        }
        const tape = yield* snapshotOf(select, viewer)
        const numbers = tape.map((trade) => trade.tradeNumber)
        // 67 numbers, 22265 to 22331, each once: Stockbit saw all of them.
        assert.lengthOf(numbers, 67)
        assert.lengthOf(new Set(numbers), 67)
        assert.strictEqual(numbers[0], "22265")
        assert.strictEqual(numbers.at(-1), "22331")
        const first = byNumber(tape, "22265")
        assert.deepStrictEqual(
          {
            feeds: first.feeds,
            side: first.side,
            lots: first.lots,
            // Stockbit's sub-second time, not Ajaib's whole second.
            time: DateTime.formatIso(first.time),
          },
          {
            feeds: ["Stockbit", "Ajaib"],
            side: "buy",
            lots: 17,
            time: "2026-11-09T02:00:00.002Z",
          }
        )
        const ajaibSaw = new Set(
          recorded.session1.map((frame) =>
            String(Number(JSON.parse(frame).tradeNum.slice(8)))
          )
        )
        const stockbitOnly = tape.filter(
          (trade) => !ajaibSaw.has(trade.tradeNumber)
        )
        assert.lengthOf(stockbitOnly, 7)
        for (const trade of stockbitOnly)
          assert.deepStrictEqual(trade.feeds, ["Stockbit"])
      })
  )

  it.effect(
    "Ajaib fills a side Stockbit left unspecified; Stockbit's board wins",
    () =>
      Effect.gen(function* () {
        const { ingest, viewer, select } = yield* tradingDay()
        const socket = yield* relay(ingest)
        // 22265 as Stockbit would send it without an action.
        const { action: _, ...unspecified } = stockbitRecorded.session1[0]!
        const [tn] = stockbitRecorded.boards
        yield* ingest(socket, yield* stockbit([unspecified, tn!], "A"))
        yield* ingest(
          socket,
          yield* ajaib([
            recorded.session1[0]!,
            ...stockbitRecorded.ajaibTwins.tn,
          ])
        )
        const tape = yield* snapshotOf(select, viewer)
        assert.strictEqual(byNumber(tape, "22265").side, "buy")
        // Ajaib's frame has no market_type; Stockbit says TN.
        assert.deepStrictEqual(
          {
            board: byNumber(tape, "26320").board,
            side: byNumber(tape, "26320").side,
          },
          { board: "TN", side: "buy" }
        )
      })
  )

  it.effect(
    "the opening match and negotiated prints have no side, whatever Ajaib's type says",
    () =>
      Effect.gen(function* () {
        const { ingest, viewer, select } = yield* tradingDay()
        const socket = yield* relay(ingest)
        const [, ng, oddLot] = stockbitRecorded.boards
        // An Ajaib twin of the negotiated print, typed BUY.
        const ngTwin = JSON.stringify({
          ...JSON.parse(stockbitRecorded.ajaibTwins.tn[0]!),
          ticker: ng!.code,
          type: "BUY",
          tradeNum: `20261109${String(ng!.tradeNumber).padStart(10, "0")}`,
        })
        yield* ingest(
          socket,
          yield* ajaib([...stockbitRecorded.ajaibTwins.openingMatch, ngTwin])
        )
        yield* ingest(
          socket,
          yield* stockbit([...stockbitRecorded.openingMatch, ng!, oddLot!], "B")
        )
        const tape = yield* snapshotOf(select, viewer)
        const match = tape.filter((trade) =>
          DateTime.formatIso(trade.time).startsWith("2026-11-09T01:58:00")
        )
        assert.lengthOf(match, 20)
        for (const trade of match) {
          assert.strictEqual(trade.side, "none")
          assert.deepStrictEqual(trade.feeds, ["Stockbit", "Ajaib"])
        }
        assert.deepStrictEqual(
          {
            board: byNumber(tape, "30536").board,
            side: byNumber(tape, "30536").side,
          },
          { board: "NG", side: "none" }
        )
        // 50 shares on the negotiated board.
        assert.strictEqual(byNumber(tape, "30549").lots, 0.5)
      })
  )

  // VKTR's block of 2026-12-29: Stockbit was silent, and Ajaib's frame named no
  // board.
  const ajaibOnly = (lot: number, market_type?: string) =>
    JSON.stringify({
      ...JSON.parse(recorded.session1[0]!),
      ticker: "VKTR",
      type: "BUY",
      price: 200,
      lot,
      tradedAt: "2026-11-09T09:00:30.000+07:00",
      tradeNum: "202611090000040003",
      ...(market_type === undefined ? {} : { market_type }),
    })

  it.effect.each([
    { lot: 21_250_000, board: "NG", side: "none" },
    { lot: 50_001, board: "NG", side: "none" },
    { lot: 0.5, board: "NG", side: "none" },
    { lot: 0, board: "NG", side: "none" },
    { lot: 50_000, board: "RG", side: "buy" },
    { lot: 1, board: "RG", side: "buy" },
    { lot: 50_001, market_type: "RG", board: "RG", side: "buy" },
    { lot: 50_001, market_type: "TN", board: "TN", side: "buy" },
  ])(
    "an Ajaib trade of $lot lots, market_type $market_type, is on $board",
    ({ lot, market_type, board, side }) =>
      Effect.gen(function* () {
        const { ingest, viewer, select } = yield* tradingDay()
        const socket = yield* relay(ingest)
        yield* ingest(socket, yield* ajaib([ajaibOnly(lot, market_type)]))
        yield* TestClock.adjust("5 seconds")
        const page = yield* viewer()
        yield* select(page, "VKTR")
        const [snapshot] = yield* page.received
        const trade = byNumber(snapshot!.tape, "40003")
        assert.deepStrictEqual(
          { lots: trade.lots, board: trade.board, side: trade.side },
          { lots: lot, board, side }
        )
        assert.lengthOf(snapshot!.candles, board === "RG" ? 1 : 0)
      })
  )

  it.effect("Stockbit's copy of an oversized Ajaib trade sets its board", () =>
    Effect.gen(function* () {
      const { ingest, viewer, select } = yield* tradingDay()
      const socket = yield* relay(ingest)
      yield* ingest(socket, yield* ajaib([ajaibOnly(60_000)]))
      yield* ingest(
        socket,
        yield* stockbit(
          [
            {
              tradeWib: "09:00:30.000",
              code: "VKTR",
              price: 200,
              volume: 6_000_000,
              action: 1,
              board: 2,
              tradeNumber: 40003,
            },
          ],
          "A"
        )
      )
      const trade = byNumber(yield* snapshotOf(select, viewer), "40003")
      assert.deepStrictEqual(
        { board: trade.board, side: trade.side, feeds: trade.feeds },
        { board: "TN", side: "buy", feeds: ["Stockbit", "Ajaib"] }
      )
    })
  )

  // The recorded Ajaib frames and Stockbit rows of these trade numbers.
  const ajaibOf = (...numbers: ReadonlyArray<string>) =>
    ajaib(
      recorded.session1.filter((frame) =>
        numbers.includes(JSON.parse(frame).tradeNum.slice(-5))
      )
    )
  const rowOf = (number: number) =>
    stockbitRecorded.session1.find((row) => row.tradeNumber === number)!

  // A day with a page open and trade 22275 on it, both feeds heard: a feed's
  // first frame changes the market conditions, which sends a delta of its own.
  const bothHeard = Effect.gen(function* () {
    const day = yield* tradingDay()
    const page = yield* day.viewer()
    yield* day.select(page)
    const socket = yield* relay(day.ingest)
    yield* day.ingest(socket, yield* stockbit([rowOf(22_275)], "A"))
    yield* day.ingest(socket, yield* ajaibOf("22275"))
    yield* TestClock.adjust("1 second")
    // Every message the page got since the last call.
    let read = (yield* page.received).length
    const news = Effect.gen(function* () {
      const received = yield* page.received
      const unread = received.slice(read)
      read = received.length
      return unread
    })
    return { ...day, page, socket, news }
  })

  // The trades a page holds after `messages`, as it shows them: a later copy
  // replaces an earlier one, and it reads no trade's feeds.
  const shownBy = (messages: ReadonlyArray<Pick<ViewerDown, "tape">>) => {
    const held = new Map<string, Omit<RunningTrade, "feeds">>()
    for (const { tape } of messages)
      for (const { feeds: _, ...shown } of tape)
        held.set(shown.tradeNumber, shown)
    return [...held.values()].sort(
      (a, b) => Number(a.tradeNumber) - Number(b.tradeNumber)
    )
  }

  it.effect("a copy that changes only a trade's feeds sends nothing", () =>
    Effect.gen(function* () {
      const { ingest, viewer, select, socket, page, news } = yield* bothHeard
      const rows = [rowOf(22_265), rowOf(22_266)]
      yield* ingest(socket, yield* stockbit(rows, "A"))
      yield* TestClock.adjust("250 millis")
      assert.deepStrictEqual((yield* news).map(tapeOf), [["22265", "22266"]])

      // Ajaib's copies, about a second behind.
      yield* TestClock.adjust("750 millis")
      yield* ingest(socket, yield* ajaibOf("22265", "22266"))
      yield* ingest(socket, yield* stockbit(rows, "B"))
      yield* TestClock.adjust("1 second")
      assert.deepStrictEqual(yield* news, [])

      // The day holds the merged trades, and a page that joins now shows the
      // same ones as the page open all along.
      const joined = yield* snapshotOf(select, viewer)
      assert.deepStrictEqual(
        joined.map((trade) => trade.feeds.join()),
        ["Stockbit,Ajaib", "Stockbit,Ajaib", "Stockbit,Ajaib"]
      )
      assert.deepStrictEqual(
        shownBy(yield* page.received),
        shownBy([{ tape: joined }])
      )
    })
  )

  it.effect("a copy that changes a trade's side sends it again", () =>
    Effect.gen(function* () {
      const { ingest, viewer, select, socket, page, news } = yield* bothHeard
      const { action: _, ...unspecified } = rowOf(22_265)
      yield* ingest(socket, yield* stockbit([unspecified, rowOf(22_266)], "A"))
      yield* TestClock.adjust("1 second")
      const [sent] = yield* news
      assert.strictEqual(byNumber(sent!.tape, "22265").side, "none")

      yield* ingest(socket, yield* ajaibOf("22265", "22266"))
      yield* TestClock.adjust("1 second")
      const again = yield* news
      assert.deepStrictEqual(again.map(tapeOf), [["22265"]])
      const [trade] = again[0]!.tape
      assert.deepStrictEqual(
        { side: trade!.side, feeds: trade!.feeds },
        { side: "buy", feeds: ["Stockbit", "Ajaib"] }
      )
      assert.deepStrictEqual(
        shownBy(yield* page.received),
        shownBy([{ tape: yield* snapshotOf(select, viewer) }])
      )
    })
  )

  it.effect(
    "a trade still waiting for its delta goes out with every feed that saw it",
    () =>
      Effect.gen(function* () {
        const { ingest, socket, news } = yield* bothHeard
        yield* ingest(socket, yield* stockbit([rowOf(22_265)], "A"))
        yield* TestClock.adjust("100 millis")
        yield* ingest(socket, yield* ajaibOf("22265"))
        yield* TestClock.adjust("1 second")
        assert.deepStrictEqual(
          (yield* news).map(({ tape }) => tape.map((trade) => trade.feeds)),
          [[["Stockbit", "Ajaib"]]]
        )
      })
  )

  // Ajaib's trade, in use on a silent Stockbit, then Stockbit's copy of it.
  it.effect.each([
    { change: "nothing", row: {}, sent: [] },
    { change: "the time", row: { tradeWib: "09:00:30.250" }, sent: ["40003"] },
    { change: "the code", row: { code: "BREN" }, sent: ["40003"] },
    { change: "the price", row: { price: 202 }, sent: ["40003"] },
    { change: "the lots", row: { volume: 200 }, sent: ["40003"] },
    { change: "the side", row: { action: 2 }, sent: ["40003"] },
    { change: "the board", row: { board: 2 }, sent: ["40003"] },
  ])(
    "Stockbit's copy of Ajaib's trade that changes $change sends $sent",
    ({ row, sent }) =>
      Effect.gen(function* () {
        const { ingest, viewer, select, socket, page, news } = yield* bothHeard
        yield* ingest(socket, yield* ajaib([ajaibOnly(1)]))
        yield* TestClock.adjust("10 seconds")
        assert.deepStrictEqual((yield* news).flatMap(tapeOf), ["40003"])

        const same: StockbitRow = {
          tradeWib: "09:00:30.000",
          code: "VKTR",
          price: 200,
          volume: 100,
          action: 1,
          board: 1,
          tradeNumber: 40_003,
        }
        yield* ingest(socket, yield* stockbit([{ ...same, ...row }], "A"))
        yield* TestClock.adjust("1 second")
        assert.deepStrictEqual((yield* news).flatMap(tapeOf), sent)
        assert.deepStrictEqual(
          shownBy(yield* page.received),
          shownBy([{ tape: yield* snapshotOf(select, viewer) }])
        )
      })
  )

  it.effect(
    "Stockbit's copy of a trade the full tape evicted still corrects its candle inside the merge window",
    () =>
      Effect.gen(function* () {
        const { ingest, viewer, select } = yield* tradingDay()
        const socket = yield* relay(ingest)
        const template = JSON.parse(recorded.session1[0]!)
        // 10,001 BREN trades at 2130 in one minute: the lowest number leaves
        // the tape as the 10,001st arrives.
        const frames = Array.from({ length: 10_001 }, (_, i) =>
          JSON.stringify({
            ...template,
            tradeNum: `20261109${String(30_000 + i).padStart(10, "0")}`,
          })
        )
        yield* ingest(socket, yield* ajaib(frames))
        yield* TestClock.adjust("5 seconds")
        // Stockbit's copy of the evicted trade, 224 ms later, at 2200.
        yield* TestClock.adjust("224 millis")
        yield* ingest(
          socket,
          yield* stockbit(
            [
              {
                tradeWib: "09:00:00.500",
                code: "BREN",
                price: 2200,
                volume: 1700,
                action: 1,
                board: 1,
                tradeNumber: 30_000,
              },
            ],
            "A"
          )
        )
        const page = yield* viewer()
        yield* select(page, "BREN")
        const [snapshot] = yield* page.received
        const [candle] = snapshot!.candles
        // The evicted trade opens the minute's candle: Stockbit's price.
        assert.deepStrictEqual(
          {
            open: candle?.open,
            high: candle?.high,
            frequency: candle?.frequency,
          },
          { open: 2200, high: 2200, frequency: 10_001 }
        )
      })
  )
})

// UNTR around the open: the 08:58 opening match from the probe, then made-up
// trades in session 1, two of them off the regular board.
const untr = (
  tradeNumber: number,
  tradeWib: string,
  price: number,
  volume: number,
  board = 1
): StockbitRow => ({
  tradeWib,
  code: "UNTR",
  price,
  volume,
  action: 1,
  board,
  tradeNumber,
})
const untrSession = [
  untr(40001, "09:00:10.000", 23300, 200),
  untr(40002, "09:00:20.000", 23150, 100),
  // A negotiated block and a cash-board print, far off the market.
  untr(40003, "09:00:30.000", 30000, 50000, 3),
  untr(40004, "09:00:40.000", 10000, 100, 2),
  untr(40005, "09:00:59.900", 23250, 300),
  untr(40006, "09:01:05.000", 23275, 100),
]

const figures = (candle: Candle | undefined) =>
  candle && {
    minute: DateTime.formatIso(candle.minute),
    ohlc: [candle.open, candle.high, candle.low, candle.close],
    volume: candle.volume,
    value: candle.value,
    frequency: candle.frequency,
  }

const candlesOf = (
  messages: ReadonlyArray<ViewerDown>,
  code: string
): ReadonlyArray<Candle> =>
  messages.flatMap((message) =>
    message.candles.filter((candle) => candle.code === code)
  )

describe("candles", () => {
  it.effect(
    "RG trades only, each in its own minute; the opening match makes its own candle",
    () =>
      Effect.gen(function* () {
        const { ingest, viewer, select } = yield* tradingDay()
        const socket = yield* relay(ingest)
        // Ajaib's copies of the match, typed SELL, change nothing.
        yield* ingest(
          socket,
          yield* ajaib(stockbitRecorded.ajaibTwins.openingMatch)
        )
        yield* ingest(
          socket,
          yield* stockbit(
            [...stockbitRecorded.openingMatch, ...untrSession],
            "A"
          )
        )
        const page = yield* viewer()
        yield* select(page, "UNTR")
        const [snapshot] = yield* page.received
        assert.deepStrictEqual(snapshot!.candles.map(figures), [
          {
            minute: "2026-11-09T01:58:00.000Z",
            ohlc: [23200, 23200, 23200, 23200],
            volume: 54,
            value: 23200 * 5400,
            frequency: 20,
          },
          {
            minute: "2026-11-09T02:00:00.000Z",
            ohlc: [23300, 23300, 23150, 23250],
            volume: 6,
            value: 23300 * 200 + 23150 * 100 + 23250 * 300,
            frequency: 3,
          },
          {
            minute: "2026-11-09T02:01:00.000Z",
            ohlc: [23275, 23275, 23275, 23275],
            volume: 1,
            value: 23275 * 100,
            frequency: 1,
          },
        ])
      })
  )

  it.effect(
    "a late trade resends its own minute's candle, though the next has begun",
    () =>
      Effect.gen(function* () {
        const { ingest, viewer, select } = yield* tradingDay()
        const page = yield* viewer()
        yield* select(page, "UNTR")
        const socket = yield* relay(ingest)
        const [first, ...rest] = untrSession
        yield* ingest(socket, yield* stockbit(rest, "A"))
        yield* TestClock.adjust("250 millis")
        yield* ingest(socket, yield* stockbit([first!], "A"))
        yield* TestClock.adjust("250 millis")

        const [, before, after] = yield* page.received
        assert.deepStrictEqual(
          candlesOf([before!], "UNTR").map((candle) => candle.open),
          [23150, 23275]
        )
        // Only 09:00's candle, now opened by the earlier trade number.
        assert.deepStrictEqual(candlesOf([after!], "UNTR").map(figures), [
          {
            minute: "2026-11-09T02:00:00.000Z",
            ohlc: [23300, 23300, 23150, 23250],
            volume: 6,
            value: 23300 * 200 + 23150 * 100 + 23250 * 300,
            frequency: 3,
          },
        ])
      })
  )

  it.effect(
    "Stockbit's time moves a trade Ajaib rounded into the next minute back to its own",
    () =>
      Effect.gen(function* () {
        const { ingest, viewer, select } = yield* tradingDay()
        const socket = yield* relay(ingest)
        const late = untrSession[4]!
        // Ajaib rounds 09:00:59.900 up to 09:01:00.
        const rounded = JSON.stringify({
          ...JSON.parse(stockbitRecorded.ajaibTwins.tn[0]!),
          ticker: late.code,
          type: "BUY",
          price: late.price,
          lot: late.volume / 100,
          tradedAt: "2026-11-09T09:01:00+07:00",
          tradeNum: `20261109${String(late.tradeNumber).padStart(10, "0")}`,
        })
        yield* ingest(socket, yield* ajaib([rounded]))
        yield* TestClock.adjust("5 seconds")
        const early = yield* viewer()
        yield* select(early, "UNTR")
        const [before] = yield* early.received
        assert.deepStrictEqual(
          before!.candles.map((candle) => DateTime.formatIso(candle.minute)),
          ["2026-11-09T02:01:00.000Z"]
        )

        yield* TestClock.adjust("1 second")
        yield* ingest(socket, yield* stockbit([late], "A"))
        const page = yield* viewer()
        yield* select(page, "UNTR")
        const [snapshot] = yield* page.received
        assert.deepStrictEqual(snapshot!.candles.map(figures), [
          {
            minute: "2026-11-09T02:00:00.000Z",
            ohlc: [23250, 23250, 23250, 23250],
            volume: 3,
            value: 23250 * 300,
            frequency: 1,
          },
        ])
      })
  )

  it.effect(
    "a delta's and a snapshot's candles carry the value bought and sold; the opening match counts in value only",
    () =>
      Effect.gen(function* () {
        const { ingest, viewer, select } = yield* tradingDay()
        const live = yield* viewer()
        yield* select(live, "UNTR")
        const socket = yield* relay(ingest)
        yield* ingest(
          socket,
          yield* stockbit(
            [
              ...stockbitRecorded.openingMatch,
              untr(40001, "09:00:10.000", 23300, 200),
              { ...untr(40002, "09:00:20.000", 23150, 100), action: 2 },
            ],
            "A"
          )
        )
        yield* TestClock.adjust("250 millis")
        const split = (candle: Candle) => ({
          minute: DateTime.formatIso(candle.minute),
          value: candle.value,
          buyValue: candle.buyValue,
          sellValue: candle.sellValue,
        })
        const expected = [
          {
            minute: "2026-11-09T01:58:00.000Z",
            value: 23200 * 5400,
            buyValue: 0,
            sellValue: 0,
          },
          {
            minute: "2026-11-09T02:00:00.000Z",
            value: 23300 * 200 + 23150 * 100,
            buyValue: 23300 * 200,
            sellValue: 23150 * 100,
          },
        ]
        const [, delta] = yield* live.received
        assert.deepStrictEqual(candlesOf([delta!], "UNTR").map(split), expected)
        const page = yield* viewer()
        yield* select(page, "UNTR")
        const [snapshot] = yield* page.received
        assert.deepStrictEqual(snapshot!.candles.map(split), expected)
      })
  )

  it.effect("IHSG's candles come from its liveprice frames", () =>
    Effect.gen(function* () {
      const { ingest, viewer, select } = yield* tradingDay()
      const socket = yield* relay(ingest)
      yield* ingest(socket, yield* livePrices(recordedIhsg.ihsg, "A"))
      // Connection B repeats them: nothing counts twice.
      yield* ingest(socket, yield* livePrices(recordedIhsg.ihsg, "B"))
      const page = yield* viewer()
      yield* select(page, "IHSG")
      const [snapshot] = yield* page.received
      assert.deepStrictEqual(snapshot!.candles.map(figures), [
        {
          // The first frame sets the base: only what traded after it counts.
          minute: "2026-11-09T07:15:00.000Z",
          ohlc: [4975.55, 4979.874, 4975.55, 4979.874],
          volume: (23_884_163_300 - 23_883_768_100) / 100,
          value: 4_136_495_385_800 - 4_136_209_751_400,
          frequency: 661_626 - 661_544,
        },
        {
          minute: "2026-11-09T07:19:00.000Z",
          ohlc: [4970.272, 4972.39, 4970.272, 4971.287],
          volume: (24_187_023_700 - 23_884_163_300) / 100,
          value: 4_224_616_955_900 - 4_136_495_385_800,
          frequency: 674_825 - 661_626,
        },
      ])
    })
  )
})

// Spec apinrdw/kumora#510 (tickets apinrdw/kumora#512 and #513): the object
// decides each code's sweep alerts once a sweep's second closes, whatever
// viewers selected, sends them in the next delta and keeps them for
// snapshots, and a restarted one ranks the stored sweeps before it alerts.
// 09:00:00 WIB and `second` seconds, to the millisecond.
const secondWib = (second: number, ms = "000") =>
  `09:0${Math.floor(second / 60)}:${String(second % 60).padStart(2, "0")}.${ms}`

describe("sweep alerts", () => {
  // 100 one-lot buy sweeps of UNTR, one a second from 09:00:00 WIB, numbered
  // from `first`: its buy side's warm-up.
  const warmUntr = (first: number) =>
    Array.from({ length: 100 }, (_, index) =>
      untr(first + index, secondWib(index), 23300, 100)
    )

  // UNTR's buy alerts the deltas `page` received carried, by their lots.
  const alertedLots = (page: FakeSocket) =>
    Effect.map(page.received, (received) =>
      received.flatMap((message) =>
        message._tag === "Delta"
          ? (message.sweepAlerts ?? []).map((alert) => alert.lots)
          : []
      )
    )

  it.effect(
    "a delta carries a code's alert, with its sweep's trade numbers, though no viewer selected the code",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(DateTime.toEpochMillis(wibAt("09:01:42.500")))
        const { ingest, viewer, select } = yield* tradingDay()
        const socket = yield* relay(ingest)
        const page = yield* viewer()
        yield* select(page, "BBCA")
        yield* ingest(
          socket,
          yield* stockbit(
            [
              ...warmUntr(41000),
              untr(41101, "09:01:41.100", 23300, 4000),
              untr(41102, "09:01:41.200", 23325, 6000),
              // A later second closes the big sweep's.
              { ...untr(41103, "09:01:42.000", 8000, 100), code: "BBCA" },
            ],
            "A"
          )
        )
        yield* TestClock.adjust("250 millis")
        const deltas = (yield* page.received).filter(
          (message) => message._tag === "Delta"
        )
        assert.deepStrictEqual(
          deltas.flatMap((delta) => delta.sweepAlerts ?? []),
          [
            {
              code: StockCode.make("UNTR"),
              side: "buy",
              lots: 100,
              tradeNumbers: [
                TradeNumber.make("41101"),
                TradeNumber.make("41102"),
              ],
            },
          ]
        )
        // UNTR's sweeps themselves go only to a viewer that selected it.
        assert.deepStrictEqual(
          deltas.flatMap((delta) =>
            (delta.sweeps ?? []).map((minute) => minute.code)
          ),
          []
        )
      })
  )

  it.effect("a negotiated or cash-board trade never alerts, however big", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(wibAt("09:01:42.500")))
      const { ingest, viewer, select } = yield* tradingDay()
      const socket = yield* relay(ingest)
      const page = yield* viewer()
      yield* select(page, "BBCA")
      yield* ingest(
        socket,
        yield* stockbit(
          [
            ...warmUntr(41000),
            // Against 100 one-lot buy sweeps, any regular-board buy
            // would alert.
            untr(41100, "09:01:40.100", 23300, 90_000, 3),
            untr(41101, "09:01:41.100", 23300, 90_000, 2),
            { ...untr(41102, "09:01:42.000", 8000, 100), code: "BBCA" },
          ],
          "A"
        )
      )
      yield* TestClock.adjust("250 millis")
      assert.deepStrictEqual(yield* alertedLots(page), [])
    })
  )

  it.effect(
    "a snapshot carries the alerts of the trades its tape holds, and not once they left it",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(DateTime.toEpochMillis(wibAt("09:01:42.500")))
        const { ingest, viewer, select } = yield* tradingDay()
        const socket = yield* relay(ingest)
        yield* ingest(
          socket,
          yield* stockbit(
            [
              ...warmUntr(41000),
              untr(41101, "09:01:41.100", 23300, 4000),
              untr(41102, "09:01:41.200", 23325, 6000),
              { ...untr(41103, "09:01:42.000", 8000, 100), code: "BBCA" },
            ],
            "A"
          )
        )
        yield* TestClock.adjust("250 millis")
        const reloaded = yield* viewer()
        yield* select(reloaded, "BBCA")
        const [snapshot] = yield* reloaded.received
        assert.deepStrictEqual(
          snapshot?._tag === "Snapshot" ? snapshot.sweepAlerts : undefined,
          [
            {
              code: StockCode.make("UNTR"),
              side: "buy",
              lots: 100,
              tradeNumbers: [
                TradeNumber.make("41101"),
                TradeNumber.make("41102"),
              ],
            },
          ]
        )

        // 200 later trades push the alert's off a snapshot's tape.
        yield* ingest(
          socket,
          yield* stockbit(
            Array.from({ length: 200 }, (_, index) => ({
              ...untr(41200 + index, "09:01:42.100", 8000, 100),
              code: "BBCA",
            })),
            "A"
          )
        )
        yield* TestClock.adjust("250 millis")
        const later = yield* viewer()
        yield* select(later, "BBCA")
        const [next] = yield* later.received
        assert.strictEqual(next?._tag, "Snapshot")
        assert.isUndefined(next?._tag === "Snapshot" && next.sweepAlerts)
      })
  )

  it.effect(
    "a restarted object ranks the stored sweeps first, so a side warmed up before it still alerts",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(DateTime.toEpochMillis(wibAt("09:01:42.500")))
        const sql = memorySql()
        const before = yield* tradingDay(undefined, sql)
        yield* before.ingest(
          yield* relay(before.ingest),
          yield* stockbit(warmUntr(41000), "A")
        )
        // Past the merge window, the flush stores the warm-up's sweeps.
        yield* TestClock.adjust("30 seconds")
        yield* before.alarm

        const { ingest, viewer, select } = yield* tradingDay(undefined, sql)
        const page = yield* viewer()
        yield* select(page, "BBCA")
        yield* ingest(
          yield* relay(ingest),
          yield* stockbit(
            [
              untr(41101, "09:02:10.100", 23300, 4000),
              untr(41102, "09:02:10.200", 23325, 6000),
              { ...untr(41103, "09:02:11.000", 8000, 100), code: "BBCA" },
            ],
            "A"
          )
        )
        yield* TestClock.adjust("250 millis")
        const deltas = (yield* page.received).filter(
          (message) => message._tag === "Delta"
        )
        assert.deepStrictEqual(
          deltas.flatMap((delta) => delta.sweepAlerts ?? []),
          [
            {
              code: StockCode.make("UNTR"),
              side: "buy",
              lots: 100,
              tradeNumbers: [
                TradeNumber.make("41101"),
                TradeNumber.make("41102"),
              ],
            },
          ]
        )
      })
  )

  it.effect(
    "a restarted object decides nothing until it ranked every stored sweep",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(DateTime.toEpochMillis(wibAt("09:01:42.500")))
        const sql = memorySql()
        const before = yield* tradingDay(undefined, sql)
        // Each second a one-lot buy sweep and, past a one-lot sell, a buy
        // sweep of 1,000 lots: a ranking holding only some of the 200 buy
        // sweeps could cut lower than 1,000.
        yield* before.ingest(
          yield* relay(before.ingest),
          yield* stockbit(
            Array.from({ length: 100 }, (_, index) => [
              untr(41000 + index * 3, secondWib(index, "100"), 23300, 100),
              {
                ...untr(41001 + index * 3, secondWib(index, "200"), 23300, 100),
                action: 2,
              },
              untr(41002 + index * 3, secondWib(index, "300"), 23300, 100_000),
            ]).flat(),
            "A"
          )
        )
        yield* TestClock.adjust("30 seconds")
        yield* before.alarm

        const { ingest, viewer, select } = yield* tradingDay(undefined, sql)
        const page = yield* viewer()
        yield* select(page, "BBCA")
        yield* ingest(
          yield* relay(ingest),
          yield* stockbit(
            [
              untr(41301, "09:02:10.100", 23300, 200),
              untr(41302, "09:02:11.100", 23300, 100_000),
              { ...untr(41303, "09:02:12.000", 8000, 100), code: "BBCA" },
            ],
            "A"
          )
        )
        yield* TestClock.adjust("250 millis")
        // 200 sweeps cut at the 2nd largest, 1,000 lots: the 2-lot sweep
        // stays silent and the 1,000-lot one ties the cutoff.
        assert.deepStrictEqual(yield* alertedLots(page), [1000])
      })
  )
})

describe("standout sweeps", () => {
  // `count` UNTR buy sweeps, one a second from 09:00:00 WIB, numbered from
  // 41000; the one at `index` has `lots(index)` lots.
  const warmUntr = (count: number, lots: (index: number) => number) =>
    Array.from({ length: count }, (_, index) =>
      untr(41000 + index, secondWib(index), 23300, lots(index) * 100)
    )

  // A BBCA trade at `wib`: its later second closes UNTR's sweeps before it.
  const closer = (tradeNumber: number, wib: string) => ({
    ...untr(tradeNumber, wib, 8000, 100),
    code: "BBCA",
  })

  // What the deltas `page` received carried: the standout sweeps, each by
  // code, side, lots and level, and the alerts' lots.
  const heard = (page: FakeSocket) =>
    Effect.map(page.received, (received) => {
      const deltas = received.flatMap((message) =>
        message._tag === "Delta" ? [message] : []
      )
      return {
        standouts: deltas.flatMap((delta) =>
          (delta.standoutSweeps ?? []).map(({ code, level, sweep }) => ({
            code,
            side: sweep.side,
            lots: sweep.lots,
            level,
          }))
        ),
        alerts: deltas.flatMap((delta) =>
          (delta.sweepAlerts ?? []).map((alert) => alert.lots)
        ),
      }
    })

  // A page that selected BBCA, never UNTR, on a fresh object, with `rows`
  // ingested at `nowWib` and the next delta sent.
  const ingested = (nowWib: string, rows: ReadonlyArray<StockbitRow>) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(wibAt(nowWib)))
      const { ingest, viewer, select } = yield* tradingDay()
      const socket = yield* relay(ingest)
      const page = yield* viewer()
      yield* select(page, "BBCA")
      yield* ingest(socket, yield* stockbit(rows, "A"))
      yield* TestClock.adjust("250 millis")
      return yield* heard(page)
    })

  it.effect(
    "a side with 99 earlier sweeps lists none, at any level, however big",
    () =>
      Effect.gen(function* () {
        const { standouts, alerts } = yield* ingested("09:01:40.500", [
          ...warmUntr(99, () => 1),
          untr(41200, "09:01:39.100", 23300, 90_000),
          closer(41201, "09:01:40.000"),
        ])
        assert.deepStrictEqual(
          { standouts, alerts },
          { standouts: [], alerts: [] }
        )
      })
  )

  it.effect(
    "each sweep's level is the smallest of 1%, 5% and 10% it reached, and only 1% alerts",
    () =>
      Effect.gen(function* () {
        // 100 buy sweeps of 1 to 100 lots, then four more, each ranked
        // against every sweep before it.
        const { standouts, alerts } = yield* ingested("09:01:44.500", [
          ...warmUntr(100, (index) => index + 1),
          // n = 100: the 1st, 5th and 10th largest are 100, 96 and 91.
          untr(41200, "09:01:40.100", 23300, 9500),
          // n = 101: the 2nd, 6th and 11th largest are 99, 95 and 91.
          untr(41201, "09:01:41.100", 23300, 9700),
          // n = 102: the 2nd largest is 99, which the sweep ties.
          untr(41202, "09:01:42.100", 23300, 9900),
          // Under the 10% cutoff.
          untr(41203, "09:01:43.100", 23300, 5000),
          closer(41204, "09:01:44.000"),
        ])
        const untrBuy = { code: StockCode.make("UNTR"), side: "buy" }
        assert.deepStrictEqual(
          { standouts, alerts },
          {
            standouts: [
              { ...untrBuy, lots: 95, level: 10 },
              { ...untrBuy, lots: 97, level: 5 },
              { ...untrBuy, lots: 99, level: 1 },
            ],
            alerts: [99],
          }
        )
      })
  )

  it.effect(
    "a sweep closed over 10 s before its decision is listed but doesn't alert",
    () =>
      Effect.gen(function* () {
        const { standouts, alerts } = yield* ingested("09:02:00.500", [
          ...warmUntr(100, () => 1),
          untr(41200, "09:01:45.100", 23300, 4000),
          closer(41201, "09:02:00.000"),
        ])
        assert.deepStrictEqual(
          { standouts, alerts },
          {
            standouts: [
              {
                code: StockCode.make("UNTR"),
                side: "buy",
                lots: 40,
                level: 1,
              },
            ],
            alerts: [],
          }
        )
      })
  )

  it.effect("a delta's standout sweep carries the whole sweep", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(wibAt("09:01:42.500")))
      const { ingest, viewer, select } = yield* tradingDay()
      const socket = yield* relay(ingest)
      const page = yield* viewer()
      yield* select(page, "BBCA")
      yield* ingest(
        socket,
        yield* stockbit(
          [
            ...warmUntr(100, () => 1),
            untr(41101, "09:01:41.100", 23300, 4000),
            untr(41102, "09:01:41.200", 23325, 6000),
            closer(41103, "09:01:42.000"),
          ],
          "A"
        )
      )
      yield* TestClock.adjust("250 millis")
      const standouts = (yield* page.received).flatMap((message) =>
        message._tag === "Delta" ? (message.standoutSweeps ?? []) : []
      )
      assert.deepStrictEqual(standouts, [
        {
          code: StockCode.make("UNTR"),
          level: 1,
          sweep: {
            side: "buy",
            firstTrade: TradeNumber.make("41101"),
            time: wibAt("09:01:41.100"),
            first: 23300,
            last: 23325,
            lots: 100,
            value: 23300 * 4000 + 23325 * 6000,
            trades: 2,
          },
        },
      ])
    })
  )

  // The standout sweeps the snapshot of a page newly opened on `day` carries,
  // each by its first trade's number and level.
  const snapshotted = (day: Effect.Success<ReturnType<typeof tradingDay>>) =>
    Effect.gen(function* () {
      const page = yield* day.viewer()
      yield* day.select(page, "BBCA")
      const [snapshot] = yield* page.received
      assert.strictEqual(snapshot?._tag, "Snapshot")
      return snapshot?._tag === "Snapshot"
        ? (snapshot.standoutSweeps ?? []).map(({ level, sweep }) => ({
            firstTrade: Number(sweep.firstTrade),
            level,
          }))
        : []
    })

  it.effect(
    "a new page's snapshot carries the day's standout sweeps, newest first",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(DateTime.toEpochMillis(wibAt("09:01:44.500")))
        const day = yield* tradingDay()
        yield* day.ingest(
          yield* relay(day.ingest),
          yield* stockbit(
            [
              ...warmUntr(100, (index) => index + 1),
              untr(41200, "09:01:40.100", 23300, 9500),
              untr(41201, "09:01:41.100", 23300, 9700),
              untr(41202, "09:01:42.100", 23300, 9900),
              closer(41203, "09:01:44.000"),
            ],
            "A"
          )
        )
        yield* TestClock.adjust("250 millis")
        assert.deepStrictEqual(yield* snapshotted(day), [
          { firstTrade: 41202, level: 1 },
          { firstTrade: 41201, level: 5 },
          { firstTrade: 41200, level: 10 },
        ])
      })
  )

  it.effect(
    "the snapshot keeps the newest 500 at each level, so 10% sweeps never push out an older 1% one",
    () =>
      Effect.gen(function* () {
        // UNTR buy sweep `index`, numbered 50000 + index, one a second from
        // 09:00:00 WIB.
        const sweepAt = (index: number, lots: number) =>
          untr(
            50_000 + index,
            `09:${String(Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}.100`,
            23300,
            lots * 100
          )
        // 1,000 sweeps of 1,000 down to 1 lots, each under every earlier
        // one, so none stands out. Then one of 2,000 lots, at 1%. Then 510
        // of 920 lots: the 10% cutoff stays at 901 or below and the 5%
        // cutoff above 920 while fewer than 620 of them ranked, so each is
        // at 10%.
        const rows = [
          ...Array.from({ length: 1000 }, (_, index) =>
            sweepAt(index, 1000 - index)
          ),
          sweepAt(1000, 2000),
          ...Array.from({ length: 510 }, (_, index) =>
            sweepAt(1001 + index, 920)
          ),
          closer(51511, "09:25:12.000"),
        ]
        yield* TestClock.setTime(DateTime.toEpochMillis(wibAt("09:25:12.500")))
        const day = yield* tradingDay()
        yield* day.ingest(yield* relay(day.ingest), yield* stockbit(rows, "A"))
        yield* TestClock.adjust("250 millis")
        assert.deepStrictEqual(yield* snapshotted(day), [
          ...Array.from({ length: STANDOUTS_PER_LEVEL }, (_, index) => ({
            firstTrade: 51510 - index,
            level: 10,
          })),
          { firstTrade: 51000, level: 1 },
        ])
      }),
    { timeout: 10_000 }
  )

  it.effect(
    "a restarted object snapshots none of the standout sweeps before it, only those it decides",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(DateTime.toEpochMillis(wibAt("09:01:42.500")))
        const sql = memorySql()
        const before = yield* tradingDay(undefined, sql)
        yield* before.ingest(
          yield* relay(before.ingest),
          yield* stockbit(
            [
              ...warmUntr(100, (index) => index + 1),
              untr(41200, "09:01:40.100", 23300, 20_000),
              closer(41201, "09:01:42.000"),
            ],
            "A"
          )
        )
        yield* TestClock.adjust("250 millis")
        assert.deepStrictEqual(yield* snapshotted(before), [
          { firstTrade: 41200, level: 1 },
        ])
        // Past the merge window, the flush stores the day's sweeps.
        yield* TestClock.adjust("30 seconds")
        yield* before.alarm

        const after = yield* tradingDay(undefined, sql)
        assert.deepStrictEqual(yield* snapshotted(after), [])
        yield* after.ingest(
          yield* relay(after.ingest),
          yield* stockbit(
            [
              untr(41300, "09:02:12.100", 23300, 20_000),
              closer(41301, "09:02:13.000"),
            ],
            "A"
          )
        )
        yield* TestClock.adjust("250 millis")
        assert.deepStrictEqual(yield* snapshotted(after), [
          { firstTrade: 41300, level: 1 },
        ])
      })
  )
})

// IHSG's `liveprice` frames from the probe, encoded back into wrapper case 9
// by `LivePrice`'s field numbers. Some frames carry only the totals.
interface LivePriceRow {
  readonly code: string
  readonly date: string
  readonly last?: number
  readonly volume: number
  readonly value: number
  readonly frequency: number
}

const livePrices = (rows: ReadonlyArray<LivePriceRow>, connection: "A" | "B") =>
  encodeIngestUp({
    _tag: "Frames",
    protocolVersion: IngestProtocolVersion,
    feed: "Stockbit",
    connection,
    receivedAt: DateTime.makeUnsafe("2026-11-09T07:15:37.000Z"),
    frames: rows.map((row) =>
      Uint8Array.from(
        messageField(9, [
          ...stringField(1, row.code),
          ...(row.last === undefined ? [] : doubleField(2, row.last)),
          ...doubleField(3, row.volume),
          ...doubleField(7, row.frequency),
          ...stringField(11, row.date),
          ...doubleField(14, row.value),
          ...varintField(18, 1),
        ])
      )
    ),
  })

// The fields of one "Feed lag" log line.
interface FeedLagLine {
  readonly feed: string
  readonly minute: string
  readonly trades: number
  readonly p50Ms: number
  readonly p99Ms: number
  readonly maxMs: number
}

// Runs `test` with every "Feed lag" line logged meanwhile, the minute
// flush's included, collected into the array it is handed.
const withFeedLagLines = <A, E, R>(
  test: (lines: ReadonlyArray<FeedLagLine>) => Effect.Effect<A, E, R>
) => {
  const lines: Array<FeedLagLine> = []
  const capture = Logger.make(({ message, fiber }) => {
    const [text] = Array.isArray(message) ? message : [message]
    if (text === "Feed lag")
      lines.push(
        fiber.getRef(References.CurrentLogAnnotations) as unknown as FeedLagLine
      )
  })
  return test(lines).pipe(Effect.provide(Logger.layer([capture])))
}

const wibAt = (time: string) => DateTime.makeUnsafe(`2026-11-09T${time}+07:00`)

// A Stockbit backfill page holding one BBCA trade at `wib`.
const stockbitPage = (tradeNumber: string, wib: string) =>
  encodeIngestUp({
    _tag: "BackfillPage",
    protocolVersion: IngestProtocolVersion,
    feed: "Stockbit",
    receivedAt: DateTime.makeUnsafe("2026-11-09T03:00:30.000Z"),
    from: TradeNumber.make(tradeNumber),
    to: TradeNumber.make(tradeNumber),
    body: JSON.stringify({
      data: {
        date: "2026-11-09",
        running_trade: [
          {
            trade_number: tradeNumber,
            time: wib,
            code: "BBCA",
            price: "9,000",
            lot: "1",
            action: "buy",
          },
        ],
      },
    }),
  })

const TEN = wibAt("10:00:00.000")
const MINUTE_TEN = "2026-11-09T03:00:00.000Z"

describe("the per-minute feed lag log", () => {
  it.effect(
    "each feed that relayed trades in a minute gets one line with its count, p50, p99 and max",
    () =>
      withFeedLagLines((lines) =>
        Effect.gen(function* () {
          yield* TestClock.setTime(DateTime.toEpochMillis(TEN))
          const { ingest } = yield* tradingDay()
          const socket = yield* relay(ingest)
          // Stockbit's ten trail the clock by 100 ms to 1 s.
          const rows = Array.from({ length: 10 }, (_, i) =>
            stockbitBefore(50_001 + i, TEN, 100 * (i + 1))
          )
          yield* ingest(socket, yield* stockbit(rows, "A"))
          // Ajaib's four by 1 s to 4 s.
          yield* ingest(
            socket,
            yield* ajaib(
              [1, 2, 3, 4].map((i) => ajaibBefore(60_000 + i, TEN, 1000 * i))
            )
          )
          yield* TestClock.setTime(
            DateTime.toEpochMillis(wibAt("10:01:04.999"))
          )
          assert.deepStrictEqual(lines, [])
          yield* TestClock.setTime(
            DateTime.toEpochMillis(wibAt("10:01:05.000"))
          )
          assert.deepStrictEqual(lines, [
            {
              feed: "Stockbit",
              minute: MINUTE_TEN,
              trades: 10,
              p50Ms: 500,
              p99Ms: 1000,
              maxMs: 1000,
            },
            {
              feed: "Ajaib",
              minute: MINUTE_TEN,
              trades: 4,
              p50Ms: 2000,
              p99Ms: 4000,
              maxMs: 4000,
            },
          ])
        })
      )
  )

  it.effect(
    "connection B's copy, a late copy and a backfilled trade change neither the count nor the percentiles",
    () =>
      withFeedLagLines((lines) =>
        Effect.gen(function* () {
          yield* TestClock.setTime(DateTime.toEpochMillis(TEN))
          const { ingest } = yield* tradingDay()
          const socket = yield* relay(ingest)
          const rows = [
            stockbitBefore(50_001, TEN, 200),
            stockbitBefore(50_002, TEN, 400),
          ]
          yield* ingest(socket, yield* stockbit(rows, "A"))
          yield* TestClock.adjust("300 millis")
          yield* ingest(socket, yield* stockbit(rows, "B"))
          yield* TestClock.adjust("20 seconds")
          yield* ingest(socket, yield* stockbit(rows, "B"))
          // A page fills a number the feeds missed, ten minutes old.
          yield* ingest(socket, yield* stockbitPage("50003", "09:50:00"))
          yield* TestClock.setTime(
            DateTime.toEpochMillis(wibAt("10:01:05.000"))
          )
          assert.deepStrictEqual(lines, [
            {
              feed: "Stockbit",
              minute: MINUTE_TEN,
              trades: 2,
              p50Ms: 200,
              p99Ms: 400,
              maxMs: 400,
            },
          ])
        })
      )
  )

  it.effect(
    "connection B's copy of a trade held only outside the tape isn't timed again",
    () =>
      withFeedLagLines((lines) =>
        Effect.gen(function* () {
          yield* TestClock.setTime(DateTime.toEpochMillis(TEN))
          const { ingest } = yield* tradingDay()
          const socket = yield* relay(ingest)
          // A full tape and one more, all on Ajaib alone: trade 1 is evicted.
          for (let batch = 0; batch < 10; batch++)
            yield* ingest(
              socket,
              yield* ajaib(
                Array.from({ length: 1_001 }, (_, i) =>
                  ajaibBefore(1 + batch * 1_001 + i, TEN, 1000)
                )
              )
            )
          // Past trade 1's merge window.
          yield* TestClock.adjust("10 seconds")
          const now = yield* DateTime.now
          const rows = [stockbitBefore(1, now, 10_000)]
          yield* ingest(socket, yield* stockbit(rows, "A"))
          yield* TestClock.adjust("300 millis")
          yield* ingest(socket, yield* stockbit(rows, "B"))
          yield* TestClock.setTime(
            DateTime.toEpochMillis(wibAt("10:01:05.000"))
          )
          assert.deepStrictEqual(
            lines
              .filter((line) => line.feed === "Stockbit")
              .map((line) => [line.trades, line.maxMs]),
            [[1, 10_000]]
          )
        })
      ),
    60_000
  )

  it.effect(
    "connection B's copy of a trade timed on the tape isn't timed again once the tape and merge window lost it",
    () =>
      withFeedLagLines((lines) =>
        Effect.gen(function* () {
          yield* TestClock.setTime(DateTime.toEpochMillis(TEN))
          const { ingest } = yield* tradingDay()
          const socket = yield* relay(ingest)
          // 10,010 trades on connection A: trades 1 to 10 are evicted.
          for (let batch = 0; batch < 10; batch++)
            yield* ingest(
              socket,
              yield* ajaib(
                Array.from({ length: 1_001 }, (_, i) =>
                  ajaibBefore(1 + batch * 1_001 + i, TEN, 1000)
                )
              )
            )
          // Past their merge windows.
          yield* TestClock.adjust("11 seconds")
          yield* ingest(
            socket,
            yield* ajaib(
              [1, 2, 3].map((n) => ajaibBefore(n, TEN, 1000)),
              "B"
            )
          )
          yield* TestClock.setTime(
            DateTime.toEpochMillis(wibAt("10:01:05.000"))
          )
          assert.deepStrictEqual(
            lines.map((line) => [line.feed, line.trades, line.maxMs]),
            [["Ajaib", 10_010, 1000]]
          )
        })
      ),
    60_000
  )

  it.effect(
    "a trade one feed relayed first is timed for the other feed at its first copy",
    () =>
      withFeedLagLines((lines) =>
        Effect.gen(function* () {
          yield* TestClock.setTime(DateTime.toEpochMillis(TEN))
          const { ingest } = yield* tradingDay()
          const socket = yield* relay(ingest)
          yield* ingest(
            socket,
            yield* stockbit([stockbitBefore(50_001, TEN, 300)], "A")
          )
          yield* TestClock.adjust("2 seconds")
          // Ajaib's copy: its whole-second time is 1 s before TEN.
          yield* ingest(socket, yield* ajaib([ajaibBefore(50_001, TEN, 1000)]))
          yield* TestClock.setTime(
            DateTime.toEpochMillis(wibAt("10:01:05.000"))
          )
          assert.deepStrictEqual(
            lines.map((line) => [line.feed, line.trades, line.maxMs]),
            [
              ["Stockbit", 1, 300],
              ["Ajaib", 1, 3000],
            ]
          )
        })
      )
  )

  it.effect("a minute with no trades for a feed writes no line for it", () =>
    withFeedLagLines((lines) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(DateTime.toEpochMillis(TEN))
        const { ingest } = yield* tradingDay()
        const socket = yield* relay(ingest)
        yield* ingest(socket, yield* ajaib([ajaibBefore(60_001, TEN, 1000)]))
        const later = wibAt("10:01:30.000")
        yield* TestClock.setTime(DateTime.toEpochMillis(later))
        yield* ingest(
          socket,
          yield* stockbit([stockbitBefore(50_001, later, 250)], "A")
        )
        yield* TestClock.setTime(DateTime.toEpochMillis(wibAt("10:04:05.000")))
        assert.deepStrictEqual(
          lines.map((line) => [line.feed, line.minute, line.trades]),
          [
            ["Ajaib", MINUTE_TEN, 1],
            ["Stockbit", "2026-11-09T03:01:00.000Z", 1],
          ]
        )
      })
    )
  )
})
