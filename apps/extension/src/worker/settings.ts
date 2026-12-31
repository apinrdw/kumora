// What the options page sets and what the service worker reports back, both
// kept in chrome.storage (spec apinrdw/kumora#138, "Batching and targets").
import { Feed, WibDate } from "@workspace/relay"
import { Effect, Option, Schema } from "effect"

import { AjaibLock } from "./ajaib-lock.ts"
import { StockbitSignIn } from "./stockbit-renewal.ts"
import { SignIn, type PinEntry, type PinStore } from "./ajaib-session.ts"
import {
  AjaibWalkPosition,
  type AjaibWalkStore,
} from "./broker-codes/ajaib-walk.ts"
import {
  HistoryPosition,
  type HistoryCatchUpStore,
  type HistoryStore,
} from "./broker-codes/history.ts"
import {
  BrokerCodesProgress,
  type IncompleteDaysStore,
} from "./broker-codes/run-queue.ts"
import {
  StallRecords,
  withStallRecord,
  type StallRecord,
} from "./broker-codes/stall-records.ts"
import { StaticHeaders } from "./broker.ts"
import { CodeListCache, RelayOutcome, type CodeListStore } from "./code-list.ts"
import {
  CorporateActionsBackfill,
  type CorporateActionsBackfillStore,
  CorporateActionsRecord,
  type CorporateActionsStore,
} from "./corporate-actions.ts"
import { ErrorLogEntry, redact, type ErrorLogStore } from "./error-log.ts"

// Where a dashboard serves: an origin, `https://host` or `http://host:port`.
export const DashboardOrigin = Schema.String.check(
  Schema.isPattern(/^https?:\/\/[^/\s]+$/)
).pipe(Schema.brand("DashboardOrigin"))
export type DashboardOrigin = typeof DashboardOrigin.Type

// Production is always relayed; one extra target (Staging, a Preview or a Dev
// stage) is optional.
const TargetName = Schema.Literals(["production", "extra"])
export type TargetName = typeof TargetName.Type

// Decision: ingest tokens live in chrome.storage.local, pasted once per target
// (apps/extension/docs/adr/0014-ingest-tokens-are-pasted-once-per-target.md)
const Settings = Schema.Struct({
  productionToken: Schema.String,
  extra: Schema.NullOr(
    Schema.Struct({ origin: DashboardOrigin, token: Schema.String })
  ),
})
export type Settings = typeof Settings.Type

const noSettings: Settings = { productionToken: "", extra: null }

// A target's ingest socket. `off` has no token; `rejected-token` and
// `reload-extension` stopped on 4403 and 4426 until the settings change.
const TargetState = Schema.Literals([
  "off",
  "connecting",
  "connected",
  "retrying",
  "rejected-token",
  "reload-extension",
])
export type TargetState = typeof TargetState.Type

const TargetStates = Schema.Record(TargetName, TargetState)
export type TargetStates = typeof TargetStates.Type

// Decision: a logged cause is redacted as text, from every credential read
// (apps/extension/docs/adr/0010-credentials-are-redacted-as-text-before-a-cause-is-stored.md)
const seenSecrets = new Set<string>()

const remember = Effect.fnUntraced(function* (secrets: ReadonlyArray<string>) {
  for (const secret of secrets) seenSecrets.add(secret)
})

type Changes = Readonly<Record<string, unknown>>

// One value under one chrome.storage key: a load that reads a missing or
// undecodable value as none, a save, and whether a change event is about it.
// `trySave` fails, and `save` dies, on a value the schema can't encode.
const storedValue = <A, I>(
  area: "local" | "session",
  key: string,
  value: Schema.Codec<A, I>
) =>
  Effect.sync(() => {
    const trySave = Effect.fnUntraced(function* (next: A) {
      const encoded = yield* Schema.encodeEffect(value)(next)
      yield* Effect.promise(() => chrome.storage[area].set({ [key]: encoded }))
    })
    return {
      load: Effect.map(
        Effect.promise(() => chrome.storage[area].get(key)),
        (stored) => Schema.decodeUnknownOption(value)(stored[key])
      ),
      trySave,
      save: (next: A) => Effect.orDie(trySave(next)),
      changed: (changes: Changes, on: string) =>
        Effect.sync(() => on === area && key in changes),
    }
  })

const settings = Effect.runSync(storedValue("local", "settings", Settings))
export const saveSettings = settings.trySave
export const isSettingsChange = settings.changed

// Settings missing or unreadable read as none, so a fresh install starts off.
export const loadSettings = Effect.gen(function* () {
  const stored = Option.getOrElse(yield* settings.load, () => noSettings)
  yield* remember([
    stored.productionToken,
    ...(stored.extra === null ? [] : [stored.extra.token]),
  ])
  return stored
})

// The states live in session storage: they describe this browser session's
// sockets only.
export const {
  load: loadTargetStates,
  save: saveTargetStates,
  changed: isTargetStatesChange,
} = Effect.runSync(storedValue("session", "targetStates", TargetStates))

// The code list, so a worker that restarts holds today's list at once and
// fetches it only once a day, with the CodeList envelope it sent, for a target
// that connects later in the day (code-list.ts).
const codeList = Effect.runSync(storedValue("local", "codeList", CodeListCache))
export const codeListStore: CodeListStore = codeList
export const isHeldCodeListChange = codeList.changed

// The held list as the options page shows it: its day and how many codes.
export const loadHeldCodeList = Effect.map(codeListStore.load, (held) =>
  Option.map(held, ({ date, codes }) => ({ date, count: codes.length }))
)

// Stockbit's corporate actions as the relay holds them: the day's replies,
// when every list was last kept and why the last try failed
// (corporate-actions.ts), which the options page shows.
const corporateActions = Effect.runSync(
  storedValue("local", "corporateActions", CorporateActionsRecord)
)
export const corporateActionsStore: CorporateActionsStore = corporateActions
export const isCorporateActionsChange = corporateActions.changed

// The corporate-action backfill's progress: each year's list kept
// (corporate-actions.ts), apart from the day's record so a backfill never
// grows the day's catch-up. The options page shows it.
const corporateActionsBackfill = Effect.runSync(
  storedValue("local", "corporateActionsBackfill", CorporateActionsBackfill)
)
export const corporateActionsBackfillStore: CorporateActionsBackfillStore =
  corporateActionsBackfill
export const isCorporateActionsBackfillChange = corporateActionsBackfill.changed

// Decision: a page asks the worker through a session storage key it answers
// (apps/extension/docs/adr/0015-pages-ask-the-worker-through-a-session-storage-key.md)
const CODE_LIST_RELAY_KEY = "codeListRelay"

const CodeListRelay = Schema.Struct({
  state: Schema.Union([Schema.Literal("asked"), RelayOutcome]),
  at: Schema.Number,
})
const decodeRelay = Schema.decodeUnknownOption(CodeListRelay)
export const {
  load: loadCodeListRelay,
  save: saveCodeListRelay,
  changed: isCodeListRelayChange,
} = Effect.runSync(storedValue("session", CODE_LIST_RELAY_KEY, CodeListRelay))

// A change that asks the worker to relay: the new value is `asked`.
export const isCodeListRelayAsk = Effect.fnUntraced(function* (
  changes: Readonly<Record<string, chrome.storage.StorageChange>>,
  area: string
) {
  if (!(yield* isCodeListRelayChange(changes, area))) return false
  const asked = decodeRelay(changes[CODE_LIST_RELAY_KEY]?.newValue)
  return Option.isSome(asked) && asked.value.state === "asked"
})

// Decision: a test-only clock offset moves the relay's schedule for e2e
// (apps/extension/docs/adr/0006-a-test-only-clock-offset-moves-the-relay-s-schedule.md)
//
// apps/e2e/support/relay-extension.ts names this key too: it sets the offset.
const clockOffset = Effect.runSync(
  storedValue("local", "clockOffsetMs", Schema.Finite)
)
export const loadClockOffset = Effect.map(
  clockOffset.load,
  Option.getOrElse(() => 0)
)
export const isClockOffsetChange = clockOffset.changed

// Decision: the Ajaib PIN lives in chrome.storage.session alone, never logged
// (apps/extension/docs/adr/0016-the-ajaib-pin-lives-in-chrome-storage-session-alone.md)
//
// Decision: each PIN entry keeps its values under keys named by its own id
// (apps/extension/docs/adr/0017-each-pin-entry-keys-its-values-by-its-own-id.md)
const ENTRY_KEY = "ajaibPinEntry"
const PIN_PREFIX = "ajaibPin."
const SIGN_IN_PREFIX = "ajaibSignIn."
const TYPING_PREFIX = "ajaibPinTyping."
const ENTRY_PREFIXES = [PIN_PREFIX, SIGN_IN_PREFIX, TYPING_PREFIX]

export const AjaibPin = Schema.String.check(Schema.isPattern(/^\d{6}$/)).pipe(
  Schema.brand("AjaibPin")
)
export type AjaibPin = typeof AjaibPin.Type

const decodePin = Schema.decodeUnknownOption(AjaibPin)
const decodeSignIn = Schema.decodeUnknownOption(SignIn)
const decodeEntry = Schema.decodeUnknownOption(Schema.String)

// A new entry: tried once, on the next tick with an Ajaib tab, then kept for
// the lock screen until Chrome closes or Ajaib refuses it (ajaib-session.ts).
// Older entries go, all but the newest should two saves overlap.
export const savePin = Effect.fnUntraced(function* (pin: AjaibPin) {
  const entry = yield* Effect.sync(() => crypto.randomUUID())
  const waiting: SignIn = { state: "waiting" }
  yield* Effect.promise(() =>
    chrome.storage.session.set({
      [ENTRY_KEY]: entry,
      [`${PIN_PREFIX}${entry}`]: pin,
      [`${SIGN_IN_PREFIX}${entry}`]: waiting,
    })
  )
  const stored = yield* Effect.promise(() => chrome.storage.session.get(null))
  const newest = Option.getOrElse(decodeEntry(stored[ENTRY_KEY]), () => entry)
  const older = Object.keys(stored).filter(
    (key) =>
      ENTRY_PREFIXES.some((prefix) => key.startsWith(prefix)) &&
      !ENTRY_PREFIXES.some((prefix) => key === `${prefix}${newest}`)
  )
  if (older.length > 0)
    yield* Effect.promise(() => chrome.storage.session.remove(older))
})

export const sessionPinStore: PinStore = {
  latest: Effect.gen(function* () {
    const stored = yield* Effect.promise(() => chrome.storage.session.get(null))
    const entry = decodeEntry(stored[ENTRY_KEY])
    if (Option.isNone(entry)) return Option.none<PinEntry>()
    const pinKey = `${PIN_PREFIX}${entry.value}`
    const signInKey = `${SIGN_IN_PREFIX}${entry.value}`
    const typingKey = `${TYPING_PREFIX}${entry.value}`
    const pin = decodePin(stored[pinKey])
    const signIn = Option.getOrElse(
      decodeSignIn(stored[signInKey]),
      (): SignIn => ({ state: "none" })
    )
    yield* remember([
      ...Option.toArray(pin),
      ...(signIn.state === "signed-in" ? [signIn.accessToken] : []),
    ])
    return Option.some<PinEntry>({
      pin,
      signIn,
      typing: stored[typingKey] === true,
      wipePin: Effect.promise(() =>
        chrome.storage.session.remove([pinKey, typingKey])
      ),
      setSignIn: Effect.fnUntraced(function* (next: SignIn) {
        if (next.state === "signed-in") yield* remember([next.accessToken])
        yield* Effect.promise(() =>
          chrome.storage.session.set({ [signInKey]: next })
        )
      }),
      setTyping: (typing) =>
        Effect.promise(() =>
          typing
            ? chrome.storage.session.set({ [typingKey]: true })
            : chrome.storage.session.remove(typingKey)
        ),
    })
  }),
}

// The newest entry's sign-in, for the options page.
export const loadSignIn = Effect.map(
  sessionPinStore.latest,
  Option.match({
    onNone: (): SignIn => ({ state: "none" }),
    onSome: ({ signIn }) => signIn,
  })
)

export const isSignInChange = Effect.fnUntraced(function* (
  changes: Readonly<Record<string, unknown>>,
  area: string
) {
  return (
    area === "session" &&
    Object.keys(changes).some(
      (key) => key === ENTRY_KEY || key.startsWith(SIGN_IN_PREFIX)
    )
  )
})

// The relayed Ajaib tab's PIN lock (ajaib-lock.ts), in session storage: it
// describes this browser session's tab only. A `locked` state is the cause
// "Ajaib locked" the options page and badge show.
const AJAIB_LOCK_KEY = "ajaibLock"
export const {
  load: loadAjaibLock,
  save: saveAjaibLock,
  changed: isAjaibLockChange,
} = Effect.runSync(storedValue("session", AJAIB_LOCK_KEY, AjaibLock))

// The Stockbit sign-in as its renewal last read it (stockbit-renewal.ts), in
// session storage beside the Ajaib lock: it describes this browser session's
// tab only, and holds no token.
export const {
  load: loadStockbitSignIn,
  save: saveStockbitSignIn,
  changed: isStockbitSignInChange,
} = Effect.runSync(storedValue("session", "stockbitSignIn", StockbitSignIn))

// The Ajaib page's latest static headers, until Chrome closes, so a
// reloaded tab's page-fetches still send them before the page makes a call.
// Decision: the worker keeps the static headers in chrome.storage.session
// (apps/extension/docs/adr/0025-the-ajaib-static-headers-live-in-chrome-storage-session-via-the-worker.md)
export const { load: loadStaticHeaders, save: saveStaticHeaders } =
  Effect.runSync(storedValue("session", "ajaibStaticHeaders", StaticHeaders))

// A value the extra target's catch-up keeps in local storage beside the
// origin it was kept for. A load captures the origin as it stands, and reads
// as none for another origin, while none is set, or when it doesn't decode.
// A save is kept for the origin its load captured, and dropped once `origin`
// stands elsewhere (target-hold.ts).
const keptForOrigin = <A, I>(
  key: string,
  value: Schema.Codec<A, I>,
  // The extra target's origin while its operation's settings hold.
  origin: Effect.Effect<Option.Option<DashboardOrigin>>
) =>
  Effect.sync(() => {
    const Kept = Schema.Struct({ origin: DashboardOrigin, value })
    let loaded = Option.none<DashboardOrigin>()
    return {
      load: Effect.gen(function* () {
        loaded = yield* origin
        const current = loaded
        if (Option.isNone(current)) return Option.none<A>()
        const stored = yield* Effect.promise(() =>
          chrome.storage.local.get(key)
        )
        return Option.map(
          Option.filter(
            Schema.decodeUnknownOption(Kept)(stored[key]),
            (kept) => kept.origin === current.value
          ),
          (kept) => kept.value
        )
      }),
      save: Effect.fnUntraced(function* (kept: A) {
        const current = yield* origin
        if (Option.isNone(loaded) || !Option.contains(current, loaded.value))
          return
        const encoded = yield* Effect.orDie(
          Schema.encodeEffect(Kept)({ origin: loaded.value, value: kept })
        )
        yield* Effect.promise(() =>
          chrome.storage.local.set({ [key]: encoded })
        )
      }),
    }
  })

// Ajaib's walk position for the day it walks (ajaib-walk.ts), in local
// storage so a restarted worker or browser carries on: Ajaib can't be asked
// where a walk stopped. Production's walk and the extra target's catch-up
// (extra-target.ts) each keep their own, the catch-up's with the origin it
// caught up, so another extra target starts its own.
export const ajaibWalkStore: Effect.Effect<AjaibWalkStore> = storedValue(
  "local",
  "brokerCodesAjaibWalk",
  AjaibWalkPosition
)
export const ajaibCatchUpStore = (
  origin: Effect.Effect<Option.Option<DashboardOrigin>>
) =>
  keptForOrigin(
    "brokerCodesAjaibCatchUp",
    AjaibWalkPosition,
    origin
  ) satisfies Effect.Effect<AjaibWalkStore>

// The days whose broker codes may still be incomplete (run-queue.ts), and
// the newest closed day the last run walked, in local storage so a
// restarted worker or browser still walks their gaps and the evenings it
// missed, and the checked days, so a restart doesn't walk them again. A
// value that doesn't decode reads as none.
const incompleteDays = Effect.runSync(
  storedValue("local", "brokerCodesIncompleteDays", Schema.Array(WibDate))
)
const lastNewestDay = Effect.runSync(
  storedValue("local", "brokerCodesLastNewestDay", WibDate)
)
// Decision: a gap walk checks an older day once
// (apps/extension/docs/adr/0029-a-gap-walk-checks-an-older-day-once.md)
//
// apps/e2e/tests/relay-extension.spec.ts names this key too: it marks days
// checked.
const checkedDays = Effect.runSync(
  storedValue("local", "brokerCodesCheckedDays", Schema.Array(WibDate))
)
const noDays = Option.getOrElse((): ReadonlyArray<WibDate> => [])

export const incompleteDaysStore: IncompleteDaysStore = {
  load: Effect.map(incompleteDays.load, noDays),
  save: incompleteDays.save,
  checked: Effect.map(checkedDays.load, noDays),
  saveChecked: checkedDays.save,
  lastNewest: lastNewestDay.load,
  saveLastNewest: lastNewestDay.save,
}

// The History walk's positions (history.ts), in local storage so a
// restarted worker or browser carries on: Production's, and the extra
// target's, kept with the origin it caught up, so another extra target
// starts its own. A value that doesn't decode reads as none, which the walk
// rebuilds.
// Decision: History positions moved to new keys, so every install rewalks
// (apps/extension/docs/adr/0018-history-positions-moved-to-new-keys.md)
const history = Effect.runSync(
  storedValue("local", "brokerCodesHistoryTrades", HistoryPosition)
)
export const historyStore: HistoryStore = history
export const isHistoryChange = history.changed

const historyCatchUpKept =
  (key: string) => (origin: Effect.Effect<Option.Option<DashboardOrigin>>) =>
    keptForOrigin(
      key,
      WibDate,
      origin
    ) satisfies Effect.Effect<HistoryCatchUpStore>
export const historyCatchUpStore = historyCatchUpKept(
  "brokerCodesHistoryTradesCatchUp"
)
export const historyCatchUpFilledStore = historyCatchUpKept(
  "brokerCodesHistoryTradesCatchUpFilled"
)

// What the broker codes run queue is doing (run-queue.ts), for the options
// page, in session storage: it describes this browser session's walks.
const BROKER_CODES_PROGRESS_KEY = "brokerCodesProgress"
export const {
  load: loadBrokerCodesProgress,
  save: saveBrokerCodesProgress,
  changed: isBrokerCodesProgressChange,
} = Effect.runSync(
  storedValue("session", BROKER_CODES_PROGRESS_KEY, BrokerCodesProgress)
)

// Decision: the Pause switch lives in chrome.storage.local and stops every walk
// (apps/extension/docs/adr/0019-the-pause-switch-lives-in-chrome-storage-local.md)
const BROKER_CODES_PAUSED_KEY = "brokerCodesPaused"
const paused = Effect.runSync(
  storedValue("local", BROKER_CODES_PAUSED_KEY, Schema.Boolean)
)
export const loadBrokerCodesPaused = Effect.map(
  paused.load,
  Option.getOrElse(() => false)
)
export const saveBrokerCodesPaused = paused.save

// A change of the switch: some(true) when it was turned on.
export const brokerCodesPausedChange = Effect.fnUntraced(function* (
  changes: Readonly<Record<string, chrome.storage.StorageChange>>,
  area: string
) {
  if (area !== "local" || !(BROKER_CODES_PAUSED_KEY in changes))
    return Option.none<boolean>()
  return Option.some(changes[BROKER_CODES_PAUSED_KEY]?.newValue === true)
})

// Decision: a page asks the worker through a session storage key it answers
// (apps/extension/docs/adr/0015-pages-ask-the-worker-through-a-session-storage-key.md)
const BROKER_CODES_RUN_KEY = "brokerCodesRun"
const BrokerCodesRun = Schema.Literals(["asked", "started"])
export const {
  load: loadBrokerCodesRun,
  save: saveBrokerCodesRun,
  changed: isBrokerCodesRunChange,
} = Effect.runSync(storedValue("session", BROKER_CODES_RUN_KEY, BrokerCodesRun))

export const isBrokerCodesRunAsk = Effect.fnUntraced(function* (
  changes: Readonly<Record<string, chrome.storage.StorageChange>>,
  area: string
) {
  return (
    (yield* isBrokerCodesRunChange(changes, area)) &&
    changes[BROKER_CODES_RUN_KEY]?.newValue === "asked"
  )
})

// Until when (epoch ms) each site's pacer stopped calling after a throttle
// (pacer.ts), in session storage for the options page and for the pacers a
// restarted service worker builds. Each site has its own key, so two pacers
// throttled at once never write over each other's.
// apps/e2e/tests/relay-extension.spec.ts names this key too: it sets a throttle.
const THROTTLED_PREFIX = "brokerCodesThrottled."
const decodeUntil = Schema.decodeUnknownOption(Schema.Finite)

export const loadThrottled = Effect.gen(function* () {
  const keys = Feed.literals.map((feed) => `${THROTTLED_PREFIX}${feed}`)
  const stored = yield* Effect.promise(() => chrome.storage.session.get(keys))
  const throttled: Partial<Record<Feed, number>> = {}
  for (const feed of Feed.literals) {
    const until = decodeUntil(stored[`${THROTTLED_PREFIX}${feed}`])
    if (Option.isSome(until)) throttled[feed] = until.value
  }
  return throttled
})

export const saveThrottled = Effect.fnUntraced(function* (
  feed: Feed,
  until: number
) {
  yield* Effect.promise(() =>
    chrome.storage.session.set({ [`${THROTTLED_PREFIX}${feed}`]: until })
  )
})

export const isThrottledChange = Effect.fnUntraced(function* (
  changes: Readonly<Record<string, unknown>>,
  area: string
) {
  return (
    area === "session" &&
    Object.keys(changes).some((key) => key.startsWith(THROTTLED_PREFIX))
  )
})

// Decision: error lines, the Relay stopped cause and stall records live in storage.session
// (apps/extension/docs/adr/0020-error-lines-live-in-chrome-storage-session.md)
const errorLog = Effect.runSync(
  storedValue("session", "relayErrors", Schema.Array(ErrorLogEntry))
)

// The PINs, sign-in tokens and ingest tokens in storage now, and every one
// the worker read before.
const knownSecrets = Effect.gen(function* () {
  const session = yield* Effect.promise(() => chrome.storage.session.get(null))
  yield* remember(
    Object.entries(session).flatMap(([key, value]) => {
      if (key.startsWith(PIN_PREFIX)) return Option.toArray(decodePin(value))
      if (!key.startsWith(SIGN_IN_PREFIX)) return []
      const signIn = decodeSignIn(value)
      return Option.isSome(signIn) && signIn.value.state === "signed-in"
        ? [signIn.value.accessToken]
        : []
    })
  )
  yield* loadSettings
  return [...seenSecrets]
})

export const errorLogStore: ErrorLogStore = {
  secrets: knownSecrets,
  load: Effect.map(
    errorLog.load,
    Option.getOrElse((): ReadonlyArray<ErrorLogEntry> => [])
  ),
  save: errorLog.save,
}
export const isErrorLogChange = errorLog.changed

// When the worker's main loop ended, and its cause, pretty-printed.
const RelayStopped = Schema.Struct({ at: Schema.Finite, cause: Schema.String })
export type RelayStopped = typeof RelayStopped.Type
// Decision: error lines, the Relay stopped cause and stall records live in storage.session
// (apps/extension/docs/adr/0020-error-lines-live-in-chrome-storage-session.md)
const RELAY_STOPPED_KEY = "relayStopped"
const relayStopped = Effect.runSync(
  storedValue("session", RELAY_STOPPED_KEY, RelayStopped)
)
export const loadRelayStopped = relayStopped.load
export const isRelayStoppedChange = relayStopped.changed

export const saveRelayStopped = Effect.fnUntraced(function* (
  stopped: RelayStopped
) {
  const cause = yield* redact(stopped.cause, yield* knownSecrets)
  yield* relayStopped.save({ ...stopped, cause })
})

// A worker that starts again runs the relay again.
export const clearRelayStopped = Effect.promise(() =>
  chrome.storage.session.remove(RELAY_STOPPED_KEY)
)

// Decision: error lines, the Relay stopped cause and stall records live in storage.session
// (apps/extension/docs/adr/0020-error-lines-live-in-chrome-storage-session.md)
const stalls = Effect.runSync(
  storedValue("session", "brokerCodesStalls", StallRecords)
)

// The Ajaib walks' stall records (stall-records.ts), oldest first.
export const stallRecordStore = {
  load: Effect.map(
    stalls.load,
    Option.getOrElse((): ReadonlyArray<StallRecord> => [])
  ),
  // Keeps `record`, in place of its stall's earlier write.
  record: (record: StallRecord): Effect.Effect<void> =>
    Effect.flatMap(stallRecordStore.load, (kept) =>
      stalls.save(withStallRecord(kept, record))
    ),
}

// Diagnostics read these session keys by name, never
// `chrome.storage.session.get(null)`: the session area also holds the Ajaib
// PIN and its sign-in's tokens. See apinrdw/kumora#274.
const DIAGNOSTIC_KEYS = [
  BROKER_CODES_PROGRESS_KEY,
  BROKER_CODES_RUN_KEY,
  ...Feed.literals.map((feed) => `${THROTTLED_PREFIX}${feed}`),
  AJAIB_LOCK_KEY,
]

// The broker codes keys as stored, a missing one as null, in key order.
export const loadDiagnosticKeys = Effect.gen(function* () {
  const stored = yield* Effect.promise(() =>
    chrome.storage.session.get(DIAGNOSTIC_KEYS)
  )
  return DIAGNOSTIC_KEYS.map((key) => [key, stored[key] ?? null] as const)
})
