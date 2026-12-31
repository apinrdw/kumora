// Every value settings.ts keeps in chrome.storage, by area and key, in the
// exact shape extension 0.0.83 stored it: written here as literals, so an
// installed profile keeps its settings through an update. A shape that has to
// change needs a new key or a decode of the old shape, not a new literal.
import { afterEach, assert, describe, it, vi } from "@effect/vitest"
import { Effect, Option } from "effect"

import {
  DashboardOrigin,
  ajaibCatchUpStore,
  ajaibWalkStore,
  codeListStore,
  corporateActionsBackfillStore,
  corporateActionsStore,
  errorLogStore,
  historyCatchUpFilledStore,
  historyCatchUpStore,
  historyStore,
  incompleteDaysStore,
  isAjaibLockChange,
  isBrokerCodesProgressChange,
  isBrokerCodesRunChange,
  isClockOffsetChange,
  isCodeListRelayChange,
  isCorporateActionsBackfillChange,
  isCorporateActionsChange,
  isErrorLogChange,
  isHeldCodeListChange,
  isHistoryChange,
  isRelayStoppedChange,
  isSettingsChange,
  isStockbitSignInChange,
  isTargetStatesChange,
  loadAjaibLock,
  loadBrokerCodesPaused,
  loadBrokerCodesProgress,
  loadBrokerCodesRun,
  loadClockOffset,
  loadCodeListRelay,
  loadRelayStopped,
  loadSettings,
  loadStaticHeaders,
  loadStockbitSignIn,
  loadTargetStates,
  loadThrottled,
  saveAjaibLock,
  saveBrokerCodesPaused,
  saveBrokerCodesProgress,
  saveBrokerCodesRun,
  saveCodeListRelay,
  saveRelayStopped,
  saveSettings,
  saveStaticHeaders,
  saveStockbitSignIn,
  saveTargetStates,
  sessionPinStore,
  stallRecordStore,
} from "../src/worker/settings.ts"
import { memorySession } from "./memory-session.ts"

afterEach(() => {
  vi.unstubAllGlobals()
})

type Area = "local" | "session"

interface Stored {
  readonly area: Area
  readonly key: string
  // What 0.0.83 stored.
  readonly stored: unknown
  readonly load: Effect.Effect<unknown>
  // What `stored` reads as.
  readonly reads: unknown
  // What a missing or malformed value reads as.
  readonly none: unknown
  readonly malformed: ReadonlyArray<unknown>
  // Loads the value, then runs `clear`, then saves what it loaded.
  readonly resave?: (clear: Effect.Effect<void>) => Effect.Effect<void, unknown>
  readonly changed?: (
    changes: Readonly<Record<string, unknown>>,
    area: string
  ) => Effect.Effect<boolean>
}

const resaved =
  <A, E>(
    load: Effect.Effect<A>,
    save: (value: A) => Effect.Effect<void, E>
  ): NonNullable<Stored["resave"]> =>
  (clear) =>
    Effect.flatMap(load, (value) => Effect.andThen(clear, save(value)))

const resavedOption = <A>(
  load: Effect.Effect<Option.Option<A>>,
  save: (value: A) => Effect.Effect<void>
) => resaved(load, Option.match({ onNone: () => Effect.void, onSome: save }))

// A value that reads as none when it is missing or malformed.
const optional = <A>(
  row: Pick<Stored, "area" | "key" | "stored" | "malformed" | "changed">,
  load: Effect.Effect<Option.Option<A>>,
  save: (value: A) => Effect.Effect<void>
): Stored => ({
  ...row,
  load,
  reads: Option.some(row.stored),
  none: Option.none(),
  resave: resavedOption(load, save),
})

const ORIGIN = "https://staging.example"
const atOrigin = Effect.succeed(Option.some(DashboardOrigin.make(ORIGIN)))
const NO_SETTINGS = { productionToken: "", extra: null }

const SETTINGS = {
  productionToken: "production-ingest-91ab",
  extra: { origin: ORIGIN, token: "extra-ingest-5d2e" },
}
const WALKING = {
  day: "2026-12-30",
  pass: "second",
  page: 3,
  lastTimestamp: 1_798_600_000_000,
  fetched: 120_000,
  reached: 200_000,
  missed: [7, 50_000],
}
const STALL = {
  began: 1_798_600_000_000,
  ended: null,
  walk: "done-details",
  day: "2026-12-30",
  pass: "first",
  code: "BBCA",
  page: 2,
  pages: 9,
  kind: "refused-token",
  failures: 4,
  tokenChanged: true,
  kinds: { "refused-token": 3, "no-answer": 1, timeout: 0 },
  reloads: 1,
}

const plainRows: ReadonlyArray<Stored> = [
  {
    area: "local",
    key: "settings",
    stored: SETTINGS,
    load: loadSettings,
    reads: SETTINGS,
    none: NO_SETTINGS,
    malformed: [
      "production-ingest-91ab",
      { productionToken: "production-ingest-91ab" },
      { ...SETTINGS, productionToken: null },
      // An origin with a path, which the form never saves.
      { ...SETTINGS, extra: { ...SETTINGS.extra, origin: `${ORIGIN}/relay` } },
    ],
    resave: resaved(loadSettings, saveSettings),
    changed: isSettingsChange,
  },
  {
    area: "local",
    key: "clockOffsetMs",
    stored: -3_600_000,
    load: loadClockOffset,
    reads: -3_600_000,
    none: 0,
    malformed: ["-3600000", null, Number.NaN],
    changed: isClockOffsetChange,
  },
  {
    area: "local",
    key: "brokerCodesIncompleteDays",
    stored: ["2026-12-29", "2026-12-30"],
    load: incompleteDaysStore.load,
    reads: ["2026-12-29", "2026-12-30"],
    none: [],
    malformed: ["2026-12-30", ["2026-12-29", "2026-02-30"]],
    resave: resaved(incompleteDaysStore.load, incompleteDaysStore.save),
  },
  {
    area: "local",
    key: "brokerCodesCheckedDays",
    stored: ["2026-12-28"],
    load: incompleteDaysStore.checked,
    reads: ["2026-12-28"],
    none: [],
    malformed: [{}, [20_261_228]],
    resave: resaved(
      incompleteDaysStore.checked,
      incompleteDaysStore.saveChecked
    ),
  },
  {
    area: "local",
    key: "brokerCodesPaused",
    stored: true,
    load: loadBrokerCodesPaused,
    reads: true,
    none: false,
    malformed: ["true", 1, null],
    resave: resaved(loadBrokerCodesPaused, saveBrokerCodesPaused),
  },
  {
    area: "session",
    key: "relayErrors",
    stored: [
      { at: 1, level: "Error", message: "a line" },
      { at: 2, level: "Fatal", message: "another", cause: "Error: why" },
    ],
    load: errorLogStore.load,
    reads: [
      { at: 1, level: "Error", message: "a line" },
      { at: 2, level: "Fatal", message: "another", cause: "Error: why" },
    ],
    none: [],
    malformed: [{}, [{ at: 1, level: "Info", message: "a line" }]],
    resave: resaved(errorLogStore.load, errorLogStore.save),
    changed: isErrorLogChange,
  },
  {
    area: "session",
    key: "brokerCodesStalls",
    stored: [STALL],
    load: stallRecordStore.load,
    reads: [STALL],
    none: [],
    malformed: [STALL, [{ ...STALL, kinds: {} }]],
    resave: resaved(stallRecordStore.load, (stalls) =>
      Effect.forEach(stalls, stallRecordStore.record, { discard: true })
    ),
  },
  {
    area: "session",
    key: "brokerCodesThrottled.Ajaib",
    stored: 1_798_600_000_000,
    load: loadThrottled,
    reads: { Ajaib: 1_798_600_000_000 },
    none: {},
    malformed: ["1798600000000", null],
  },
]

const optionalRows: ReadonlyArray<Stored> = [
  optional(
    {
      area: "session",
      key: "targetStates",
      stored: { production: "connected", extra: "rejected-token" },
      malformed: [{ production: "connected" }, { production: 1, extra: "off" }],
      changed: isTargetStatesChange,
    },
    loadTargetStates,
    saveTargetStates
  ),
  optional(
    {
      area: "local",
      key: "codeList",
      stored: {
        date: "2026-12-30",
        codes: ["BBCA", "TLKM"],
        envelope: '{"type":"CodeList"}',
      },
      malformed: [
        { date: "2026-12-30", codes: ["BBCA"] },
        { date: "30 December", codes: [], envelope: "{}" },
      ],
      changed: isHeldCodeListChange,
    },
    codeListStore.load,
    codeListStore.save
  ),
  optional(
    {
      area: "local",
      key: "corporateActions",
      stored: {
        date: "2026-12-30",
        replies: [{ type: "stocksplit", envelope: "{}" }],
        fetchedAt: 1_798_600_000_000,
        failure: { at: 1_798_600_000_001, reason: "status", status: 503 },
      },
      malformed: [
        { date: "2026-12-30" },
        { date: "2026-12-30", replies: [], fetchedAt: "today" },
      ],
      changed: isCorporateActionsChange,
    },
    corporateActionsStore.load,
    corporateActionsStore.save
  ),
  optional(
    {
      area: "local",
      key: "corporateActionsBackfill",
      stored: {
        kept: [{ type: "stocksplit", year: 2025 }],
        completedAt: 1_798_600_000_000,
      },
      malformed: [{}, { kept: [{ type: "stocksplit", year: "2025" }] }],
      changed: isCorporateActionsBackfillChange,
    },
    corporateActionsBackfillStore.load,
    corporateActionsBackfillStore.save
  ),
  optional(
    {
      area: "session",
      key: "codeListRelay",
      stored: { state: "asked", at: 1_798_600_000_000 },
      malformed: ["asked", { state: "lost", at: 1 }, { state: "asked" }],
      changed: isCodeListRelayChange,
    },
    loadCodeListRelay,
    saveCodeListRelay
  ),
  optional(
    {
      area: "session",
      key: "ajaibLock",
      stored: { state: "locked", reason: "no-pin" },
      malformed: [{ state: "locked" }, { state: "open" }],
      changed: isAjaibLockChange,
    },
    loadAjaibLock,
    saveAjaibLock
  ),
  optional(
    {
      area: "session",
      key: "stockbitSignIn",
      stored: { expiresAt: 1_798_600_000_000, signedOut: false },
      malformed: [{ expiresAt: 1 }, { expiresAt: "soon", signedOut: false }],
      changed: isStockbitSignInChange,
    },
    loadStockbitSignIn,
    saveStockbitSignIn
  ),
  optional(
    {
      area: "session",
      key: "ajaibStaticHeaders",
      stored: {
        base: "https://api.example",
        headers: { "x-platform": "web" },
      },
      malformed: [
        { base: "https://api.example" },
        { base: "https://api.example", headers: { "x-platform": 1 } },
      ],
    },
    loadStaticHeaders,
    saveStaticHeaders
  ),
  optional(
    {
      area: "local",
      key: "brokerCodesAjaibWalk",
      stored: WALKING,
      // The shape before `reached` and `missed`.
      malformed: [{ day: "2026-12-30", pass: "first", page: 3 }, null],
    },
    Effect.flatMap(ajaibWalkStore, (store) => store.load),
    (position) =>
      Effect.flatMap(ajaibWalkStore, (store) => store.save(position))
  ),
  optional(
    {
      area: "local",
      key: "brokerCodesLastNewestDay",
      stored: "2026-12-30",
      malformed: ["2026-02-30", 20_261_230],
    },
    incompleteDaysStore.lastNewest,
    incompleteDaysStore.saveLastNewest
  ),
  optional(
    {
      area: "local",
      key: "brokerCodesHistoryTrades",
      stored: { oldest: "2026-06-01", filled: "2025-11-03", ended: false },
      malformed: [{ oldest: "2026-06-01" }, { oldest: "June", ended: false }],
      changed: isHistoryChange,
    },
    historyStore.load,
    historyStore.save
  ),
  optional(
    {
      area: "session",
      key: "brokerCodesProgress",
      stored: {
        state: "walking",
        walk: "gaps",
        day: "2026-12-30",
        feed: "Ajaib",
        route: "done-details",
        phase: { step: "awaiting-token", since: 1, reloads: 2 },
        trades: { fetched: 10, of: null, perSecond: 2.5 },
        stockCodes: { done: 1, of: 900 },
      },
      malformed: [{ state: "walking" }, { state: "paused", cause: "rain" }],
      changed: isBrokerCodesProgressChange,
    },
    loadBrokerCodesProgress,
    saveBrokerCodesProgress
  ),
  optional(
    {
      area: "session",
      key: "brokerCodesRun",
      stored: "asked",
      malformed: ["stopped", { state: "asked" }],
      changed: isBrokerCodesRunChange,
    },
    loadBrokerCodesRun,
    saveBrokerCodesRun
  ),
  optional(
    {
      area: "session",
      key: "relayStopped",
      stored: { at: 1_798_600_000_000, cause: "Error: the relay ended" },
      malformed: [{ at: 1 }, { at: "now", cause: "" }],
      changed: isRelayStoppedChange,
    },
    loadRelayStopped,
    saveRelayStopped
  ),
]

const rows = [...plainRows, ...optionalRows]

describe("a value stored by extension 0.0.83", () => {
  it.effect.each(rows)("$area $key keeps its value and its shape", (row) =>
    Effect.gen(function* () {
      const { stored } = memorySession()
      stored[row.area][row.key] = structuredClone(row.stored)
      assert.deepStrictEqual(yield* row.load, row.reads)
      if (row.resave === undefined) return
      yield* row.resave(Effect.sync(() => delete stored[row.area][row.key]))
      assert.deepStrictEqual(stored[row.area], { [row.key]: row.stored })
      const other = row.area === "local" ? "session" : "local"
      assert.deepStrictEqual(stored[other], {})
    })
  )

  it.effect.each(rows)("$area $key reads as none when unreadable", (row) =>
    Effect.gen(function* () {
      const { stored } = memorySession()
      assert.deepStrictEqual(yield* row.load, row.none, "missing")
      for (const malformed of row.malformed) {
        stored[row.area][row.key] = malformed
        assert.deepStrictEqual(
          yield* row.load,
          row.none,
          JSON.stringify(malformed)
        )
      }
    })
  )

  it.effect.each(rows.filter((row) => row.changed !== undefined))(
    "$area $key is the only change its check answers",
    (row) =>
      Effect.gen(function* () {
        const changed = row.changed ?? (() => Effect.succeed(false))
        const other = row.area === "local" ? "session" : "local"
        assert.isTrue(yield* changed({ [row.key]: {} }, row.area))
        assert.isFalse(yield* changed({ [row.key]: {} }, other))
        for (const { key } of rows.filter((each) => each.key !== row.key))
          assert.isFalse(yield* changed({ [key]: {} }, row.area), key)
      })
  )

  it.effect("keeps the extra target's catch-up for its origin", () =>
    Effect.gen(function* () {
      const { stored } = memorySession()
      const kept = {
        brokerCodesAjaibCatchUp: { origin: ORIGIN, value: WALKING },
        brokerCodesHistoryTradesCatchUp: {
          origin: ORIGIN,
          value: "2026-06-01",
        },
        brokerCodesHistoryTradesCatchUpFilled: {
          origin: ORIGIN,
          value: "2025-11-03",
        },
      }
      Object.assign(stored.local, structuredClone(kept))
      const walk = yield* ajaibCatchUpStore(atOrigin)
      const oldest = yield* historyCatchUpStore(atOrigin)
      const filled = yield* historyCatchUpFilledStore(atOrigin)
      const read: ReadonlyArray<unknown> = [
        yield* walk.load,
        yield* oldest.load,
        yield* filled.load,
      ]
      assert.deepStrictEqual(
        read,
        Object.values(kept).map(({ value }) => Option.some(value))
      )
      const forget = (key: keyof typeof kept) =>
        Effect.sync(() => delete stored.local[key])
      yield* resavedOption(
        walk.load,
        walk.save
      )(forget("brokerCodesAjaibCatchUp"))
      yield* resavedOption(
        oldest.load,
        oldest.save
      )(forget("brokerCodesHistoryTradesCatchUp"))
      yield* resavedOption(
        filled.load,
        filled.save
      )(forget("brokerCodesHistoryTradesCatchUpFilled"))
      assert.deepStrictEqual(stored.local, kept)
    })
  )

  it.effect("keeps the PIN entry", () =>
    Effect.gen(function* () {
      const { stored } = memorySession()
      Object.assign(stored.session, {
        ajaibPinEntry: "one",
        "ajaibPin.one": "482913",
        "ajaibSignIn.one": { state: "signed-in", accessToken: "ajaib-7f3c9e" },
        "ajaibPinTyping.one": true,
      })
      const entry = yield* sessionPinStore.latest
      assert.isTrue(Option.isSome(entry))
      if (Option.isNone(entry)) return
      assert.deepStrictEqual(entry.value.pin, Option.some("482913"))
      assert.deepStrictEqual(entry.value.signIn, {
        state: "signed-in",
        accessToken: "ajaib-7f3c9e",
      })
      assert.isTrue(entry.value.typing)
    })
  )
})
