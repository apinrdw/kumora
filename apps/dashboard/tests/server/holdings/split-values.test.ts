// What holders' stakes and moves are worth around a stock split, through the
// real reads and view models over memory D1s: from the ex-date the close is
// new, while KSEI's lists still count the old shares.
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { DateTime, Effect, Layer, Logger } from "effect"

import { CustodianId } from "@/domain/holdings"
import { investorHarborView } from "@/lib/investor-harbor"
import { holdingsSummaryOf } from "@/lib/investor-harbor-summary"
import { investorTidesView } from "@/lib/investor-tides"
import { ArchiveDb, ArchiveDbError } from "@/server/archive/archive-db"
import { writeBuiltDay } from "@/server/broker-totals/db"
import { deriveMoveDay } from "@/server/holdings/above-5-moves"
import { investorHarborRead } from "@/server/holdings/investor-harbor"
import { investorTidesRead } from "@/server/holdings/investor-tides"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import {
  seedCorporateActions,
  type SeededCorporateAction,
} from "../corporate-actions/seed-corporate-actions.ts"
import { memoryHoldingsDb } from "./memory-holdings-db.ts"

const BN = 1_000_000_000

// A 1:5 split's days, a Thursday to the Tuesday KSEI's list first counts the
// new shares on.
const CUM = "2026-12-17"
const EX = "2026-12-18"
const NEXT = "2026-12-21"
const NEW = "2026-12-22"
const DAYS = [CUM, EX, NEXT, NEW] as const
// Before the split, as every above-1% month here is.
const MONTH = "2026-11-30"

const STEADY = StockCode.make("PKPK")
const BOUGHT = StockCode.make("BELI")

const SPLIT = {
  code: STEADY,
  kind: "split",
  exDate: EX,
  oldShares: 1,
  newShares: 5,
  status: "applied",
  factor: 0.2,
} satisfies SeededCorporateAction
const HELD = {
  ...SPLIT,
  status: "held",
  factor: undefined,
} satisfies SeededCorporateAction

const bothStocks = (split: SeededCorporateAction) => [
  split,
  { ...split, code: BOUGHT },
]

// STEADY: INDUK UTAMA holds 660 M old shares above 5%, SITI RAHAYU 90 M in
// November's 1% band; nobody trades. BOUGHT: CAHAYA MURNI holds 600 M old
// shares and buys 12 M more, on the list of the ex-date. Both close at
// Rp5,000 before the split and Rp1,000 from it, on each of `days`.
const world = Effect.fnUntraced(function* (
  days: ReadonlyArray<(typeof DAYS)[number]>,
  actions: ReadonlyArray<SeededCorporateAction>,
  archive?: Layer.Layer<ArchiveDb>
) {
  const holdings = memoryHoldingsDb()
  const day = holdings.database.prepare(
    "INSERT INTO above_5_day VALUES (?, 'sha', 1, '2026-12-23T00:00:00Z')"
  )
  const holder = holdings.database.prepare(
    "INSERT INTO above_5_holder VALUES (?, ?, 1, ?, ?, ?, ?, ?)"
  )
  const account = holdings.database.prepare(
    `INSERT INTO above_5_account VALUES
      (?, ?, 1, 1, 'PT HUB CUSTODIAN', ?, 'local', NULL, NULL, ?)`
  )
  const totals = memoryBrokerTotalsDb()
  for (const date of days) {
    const times = date === NEW ? 5 : 1
    const close = date === CUM ? 5_000 : 1_000
    day.run(date)
    for (const [code, name, shares, stake] of [
      [STEADY, "INDUK UTAMA", 660_000_000, 5_500],
      [
        BOUGHT,
        "CAHAYA MURNI",
        date === CUM ? 600_000_000 : 612_000_000,
        date === CUM ? 5_000 : 5_100,
      ],
    ] as const) {
      holder.run(date, code, `${code} TBK`, name, name, shares * times, stake)
      account.run(date, code, name, shares * times)
    }
    yield* writeBuiltDay(
      WibDate.make(date),
      {
        totals: [],
        candles: [STEADY, BOUGHT].map((code) => ({
          code,
          open: close,
          high: close,
          low: close,
          close,
          volume: 1,
          value: 1,
          trades: 1,
        })),
        missingTrades: 0,
      },
      1,
      DateTime.makeUnsafe(`${date}T10:00:00Z`)
    ).pipe(Effect.provide(totals.layer))
  }
  holdings.database
    .prepare("INSERT INTO above_1_month VALUES (?, 'sha', 1, ?)")
    .run(MONTH, "2026-12-07T00:00:00Z")
  holdings.database
    .prepare(
      `INSERT INTO above_1_holding VALUES
        (?, ?, 1, ?, ?, ?, NULL, 'ID', 'local', NULL, NULL, NULL, ?, 0, ?, 750)`
    )
    .run(
      MONTH,
      STEADY,
      `${STEADY} TBK`,
      "SITI RAHAYU",
      "SITI RAHAYU",
      90_000_000,
      90_000_000
    )
  const actionsDb = memoryArchiveDb()
  seedCorporateActions(actionsDb, actions)
  for (const date of days)
    yield* deriveMoveDay(WibDate.make(date)).pipe(
      Effect.provide(Layer.merge(holdings.layer, actionsDb.layer))
    )
  return Layer.mergeAll(
    holdings.layer,
    totals.layer,
    archive ?? actionsDb.layer
  )
})

const ofStock = { kind: "stock", code: STEADY } as const
const ofCustodian = {
  kind: "custodian",
  id: CustodianId.make("NAME:CUSTODIAN HUB"),
} as const

// STEADY's map as of `day`: its bands' values in Rp bn, and the shares shown.
const bandsOn = Effect.fnUntraced(function* (day: string) {
  const view = yield* investorHarborView(
    yield* investorHarborRead({ focus: ofStock }, WibDate.make(day))
  )
  return view.focus?.bands.map(({ value, holders }) => [
    value === undefined ? undefined : value.sum / BN,
    holders[0]?.shares,
  ])
})

// The split each band's list of STEADY's map as of `day` doesn't count yet.
const uncountedOn = Effect.fnUntraced(function* (day: string) {
  const view = yield* investorHarborView(
    yield* investorHarborRead({ focus: ofStock }, WibDate.make(day))
  )
  const { "5%": daily, "1%": monthly } = view.focus?.stocks.uncounted ?? {}
  return [daily?.get(STEADY), monthly?.get(STEADY)]
})

// BOUGHT's row of the period `day`, and that period's cell of the strip.
const tideOn = Effect.fnUntraced(function* (day: string) {
  const view = yield* investorTidesView(
    yield* investorTidesRead({ kind: "daily", day: WibDate.make(day) })
  )
  const stock = view?.stocks.find(({ code }) => code === BOUGHT)
  return {
    lines: stock?.lines.map(({ move, shareChange, value }) => [
      move,
      shareChange,
      value === undefined ? undefined : value / BN,
    ]),
    untided: stock?.untided,
    uncounted: stock?.uncounted,
    strip: view?.strip.find(({ period }) => period === day)?.tide,
  }
})

const unread = Layer.succeed(
  ArchiveDb,
  ArchiveDb.of({
    batch: () => Effect.fail(new ArchiveDbError({ cause: "D1 is down" })),
  })
)

// `read` with what it logs.
const logging = <A, E, R>(read: Effect.Effect<A, E, R>) => {
  const logged: Array<unknown> = []
  return read.pipe(
    Effect.provide(
      Logger.layer([Logger.make(({ message }) => logged.push(message))])
    ),
    Effect.map((value) => ({ value, logged: JSON.stringify(logged) }))
  )
}

describe("a 1:5 split on Investor Harbor", () => {
  it.effect(
    "keeps both bands' values on every day, their shares as listed",
    () =>
      Effect.gen(function* () {
        const layer = yield* world(DAYS, [SPLIT])
        const bands = yield* Effect.forEach(DAYS, bandsOn).pipe(
          Effect.provide(layer)
        )
        const old = [
          [3_300, 660_000_000],
          [450, 90_000_000],
        ]
        assert.deepStrictEqual(bands, [
          old,
          old,
          old,
          [
            [3_300, 3_300_000_000],
            [450, 90_000_000],
          ],
        ])
      })
  )

  it.effect(
    "leaves a map of the day before the ex-date as it was, once applied",
    () =>
      Effect.gen(function* () {
        const layer = yield* world([CUM], [SPLIT])
        assert.deepStrictEqual(
          yield* bandsOn(CUM).pipe(Effect.provide(layer)),
          [
            [3_300, 660_000_000],
            [450, 90_000_000],
          ]
        )
      })
  )

  it.effect("values what is held through a custodian the same way", () =>
    Effect.gen(function* () {
      const layer = yield* world([CUM, EX], bothStocks(SPLIT))
      const read = yield* investorHarborRead({ focus: ofCustodian }).pipe(
        Effect.provide(layer)
      )
      const view = yield* investorHarborView(read)
      assert(view.focus?.kind === "custodian")
      assert.deepStrictEqual(
        view.focus.book.holders.map(({ name, value = 0 }) => [
          name,
          value / BN,
        ]),
        [
          ["INDUK UTAMA", 3_300],
          ["CAHAYA MURNI", 3_060],
        ]
      )
      const summary = yield* holdingsSummaryOf(view.focus)
      assert.strictEqual(summary.value, 6_360 * BN)
      assert.strictEqual(
        view.focus.graph.nodes.find(({ name }) => name === "INDUK UTAMA")
          ?.value,
        3_300 * BN
      )
    })
  )

  it.effect("gives no value while held, until a list has the new shares", () =>
    Effect.gen(function* () {
      const layer = yield* world(DAYS, [HELD])
      assert.deepStrictEqual(
        (yield* Effect.forEach(DAYS, bandsOn).pipe(Effect.provide(layer))).map(
          (bands) => bands?.map(([value]) => value)
        ),
        [
          [3_300, 450],
          [undefined, undefined],
          [undefined, undefined],
          [3_300, undefined],
        ]
      )
    })
  )

  it.effect(
    "names the split a list doesn't count yet, where it has a value",
    () =>
      Effect.gen(function* () {
        const applied = yield* world(DAYS, [SPLIT])
        assert.deepStrictEqual(
          yield* Effect.forEach(DAYS, uncountedOn).pipe(
            Effect.provide(applied)
          ),
          [
            [undefined, undefined],
            [EX, EX],
            [EX, EX],
            [undefined, EX],
          ]
        )
        const held = yield* world(DAYS, [HELD])
        for (const on of DAYS)
          assert.deepStrictEqual(
            yield* uncountedOn(on).pipe(Effect.provide(held)),
            [undefined, undefined],
            on
          )
      })
  )

  it.effect("changes nothing by a dismissed split or a rights issue", () =>
    Effect.gen(function* () {
      const layer = yield* world(
        [CUM, EX],
        [
          { ...SPLIT, status: "dismissed" },
          {
            ...SPLIT,
            kind: "rights_issue",
            exercisePrice: 100,
          },
        ]
      )
      assert.deepStrictEqual(
        (yield* bandsOn(EX).pipe(Effect.provide(layer)))?.map(
          ([value]) => value
        ),
        [660, 90]
      )
    })
  )

  it.effect("draws no values when the splits can't be read, and logs it", () =>
    Effect.gen(function* () {
      const layer = yield* world([CUM, EX], [], unread)
      const { value: bands, logged } = yield* logging(bandsOn(EX)).pipe(
        Effect.provide(layer)
      )
      assert.deepStrictEqual(bands, [
        [undefined, 660_000_000],
        [undefined, 90_000_000],
      ])
      assert.include(logged, "Investor Harbor's splits not read")
      const read = yield* investorHarborRead(
        { focus: ofStock },
        WibDate.make(EX)
      ).pipe(Effect.provide(layer))
      assert.strictEqual(read.closes, "not read")
    })
  )
})

describe("a 1:5 split on Investor Tides", () => {
  it.effect("keeps a purchase listed on the ex-date at its full value", () =>
    Effect.gen(function* () {
      const layer = yield* world([CUM, EX], bothStocks(SPLIT))
      assert.deepStrictEqual(yield* tideOn(EX).pipe(Effect.provide(layer)), {
        lines: [["up", 12_000_000, 60]],
        untided: undefined,
        uncounted: WibDate.make(EX),
        strip: { in: 60 * BN, out: 0 },
      })
    })
  )

  it.effect("gives it no tide while the split is held, and says so", () =>
    Effect.gen(function* () {
      const layer = yield* world([CUM, EX], bothStocks(HELD))
      assert.deepStrictEqual(yield* tideOn(EX).pipe(Effect.provide(layer)), {
        lines: [["up", 12_000_000, undefined]],
        untided: "split held",
        uncounted: undefined,
        strip: undefined,
      })
    })
  )

  it.effect("has no tides when the splits can't be read, and logs it", () =>
    Effect.gen(function* () {
      const layer = yield* world([CUM, EX], [], unread)
      const { value, logged } = yield* logging(tideOn(EX)).pipe(
        Effect.provide(layer)
      )
      assert.deepStrictEqual(value, {
        lines: [["up", 12_000_000, undefined]],
        untided: "not read",
        uncounted: undefined,
        strip: undefined,
      })
      assert.include(logged, "Investor Tides' splits not read")
    })
  )
})
