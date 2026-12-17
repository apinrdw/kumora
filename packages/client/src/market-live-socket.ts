import {
  ViewerCloseCode,
  decodeViewerDown,
  encodeViewerUp,
  type ViewerDown,
  type ViewerUp,
} from "@workspace/relay"
import {
  Effect,
  Queue,
  Schedule,
  Schema,
  Stream,
  SubscriptionRef,
} from "effect"
import * as Socket from "effect/socket/Socket"

// The viewer socket closed with 4401: the page sends the visitor to sign in.
export class SignInRequired extends Schema.TaggedError<SignInRequired>()(
  "SignInRequired",
  {}
) {}

// The viewer socket closed with 4426: the page runs an older protocol version
// than the Worker, and must reload.
export class NewVersion extends Schema.TaggedError<NewVersion>()(
  "NewVersion",
  {}
) {}

// The closes the page never reconnects after: 4401 and 4426.
const isTerminal = Schema.is(Schema.Union([SignInRequired, NewVersion]))

// Decision: any close but 4401 and 4426 reconnects and resumes from a snapshot
// (packages/client/docs/adr/0001-viewer-sockets-reconnect-on-any-close-but-4401-and-4426.md)
const reconnect = Schedule.min([
  Schedule.exponential("500 millis"),
  Schedule.spaced("10 seconds"),
])

// What a snapshot answers: the Select the trading-day object read before it
// sent it, and whether the snapshot is the first on its socket, after an open
// or a reconnect. The object reads a socket's Selects in the order sent and
// answers each with one snapshot (`viewerMessage` in
// apps/dashboard/src/server/market-live/trading-day.ts), so a socket's nth
// snapshot answers its nth Select. From that snapshot on, the object counts
// the Select's codes as this socket's.
//
// Decision: a socket's nth snapshot answers its nth Select
// (packages/relay/docs/adr/0032-a-socket-s-nth-snapshot-answers-its-nth-select.md)
export interface Answered {
  readonly select: ViewerUp
  readonly first: boolean
}

// A message off the viewer socket, a snapshot with what it answers.
interface Heard {
  readonly message: ViewerDown
  readonly answered?: Answered
}

// Market Live Waves' viewer socket as a Stream of what the trading-day Durable
// Object sends: a snapshot on every (re)connect, then deltas. It sends the
// current `select` on each connect and again on every change, each answered
// with a fresh snapshot, which carries that Select, and fails only on a
// terminal close. `onReconnecting` runs each time a connection drops and
// another will be tried.
export const viewerMessages = (options: {
  readonly url: string
  readonly select: SubscriptionRef.SubscriptionRef<ViewerUp>
  readonly onReconnecting?: Effect.Effect<void>
}): Stream.Stream<
  Heard,
  SignInRequired | NewVersion,
  Socket.WebSocketConstructor
> =>
  Stream.callback<
    Heard,
    SignInRequired | NewVersion,
    Socket.WebSocketConstructor
  >((queue) =>
    Effect.gen(function* () {
      const socket = yield* Socket.makeWebSocket(options.url)
      const connection = Effect.gen(function* () {
        const pull = yield* Socket.readerString(socket)
        const writer = yield* socket.writer
        // This connection's Selects no snapshot answered yet, oldest first,
        // each held before it is written, so its snapshot never finds it
        // missing. A dropped connection's are never answered: the next one
        // starts with none.
        const unanswered: Array<ViewerUp> = []
        let first = true
        // The current value first, then each change. A write that fails ends
        // with the socket, which the reader reports.
        yield* SubscriptionRef.changes(options.select).pipe(
          Stream.runForEach((select) =>
            Effect.orDie(encodeViewerUp(select)).pipe(
              Effect.flatMap((text) => {
                unanswered.push(select)
                return writer.write(text)
              })
            )
          ),
          Effect.ignore,
          Effect.forkScoped
        )
        while (true) {
          for (const text of yield* pull) {
            const message = yield* decodeViewerDown(text)
            if (message._tag !== "Snapshot") {
              Queue.offerUnsafe(queue, { message })
              continue
            }
            // A snapshot with no Select waiting answers none the page
            // sent: it carries none, so no listener takes it for one.
            const select = unanswered.shift()
            Queue.offerUnsafe(
              queue,
              select === undefined
                ? { message }
                : { message, answered: { select, first } }
            )
            first = false
          }
        }
      }).pipe(Effect.scoped)
      return yield* connection.pipe(
        Effect.mapError((error) => {
          if (
            !Socket.isSocketError(error) ||
            error.reason._tag !== "SocketCloseError"
          )
            return error
          if (error.reason.code === ViewerCloseCode.SignInRequired)
            return new SignInRequired()
          if (error.reason.code === ViewerCloseCode.NewVersion)
            return new NewVersion()
          return error
        }),
        Effect.tapError((error) =>
          isTerminal(error)
            ? Effect.void
            : (options.onReconnecting ?? Effect.void)
        ),
        Effect.retry({
          while: (error) => !isTerminal(error),
          schedule: reconnect,
        }),
        Effect.catchTags({
          SocketError: Effect.die,
          SchemaError: Effect.die,
        })
      )
    })
  )
