// What a holder's change says across a stock split, stored and on the Stock
// page, through the real derivations and reads over memory D1s: the shares now
// less those before in new shares, so a split is never buying or selling.
//
// Decision: Holder moves are derived at parse time
// (apps/dashboard/docs/adr/0134-holder-moves-are-derived-at-parse-time.md)
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { DateTime, Effect, Layer } from "effect"

import { dailyHolders } from "@/lib/daily-holders"
import { investorHarborView } from "@/lib/investor-harbor"
import { investorTidesView } from "@/lib/investor-tides"
import { majorHolders } from "@/lib/major-holders"
import { writeBuiltDay } from "@/server/broker-totals/db"
import {
  deriveMoveMonth,
  staleMoveMonths,
} from "@/server/holdings/above-1-moves"
import { deriveMoveDay, staleMoveDays } from "@/server/holdings/above-5-moves"
import { investorHarborRead } from "@/server/holdings/investor-harbor"
import { investorTidesRead } from "@/server/holdings/investor-tides"
import { stockPage } from "@/server/holdings/stock-page"
import { insiderTab } from "@/server/ownership-changes/insider-tab"

import { history, random } from "../../domain/split-history.ts"
import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import {
  seedCorporateActions,
  type SeededCorporateAction,
} from "../corporate-actions/seed-corporate-actions.ts"
import { memoryHoldingsDb } from "./memory-holdings-db.ts"

const CODE = StockCode.make("PKPK")
const M = 1_000_000

// 1:5, whose new shares KSEI's lists count from 22 December.
const SPLIT = {
  code: CODE,
  kind: "split",
  exDate: "2026-12-18",
  oldShares: 1,
  newShares: 5,
  status: "applied",
  factor: 0.2,
  factorBasis: "terms",
} satisfies SeededCorporateAction
const HELD = {
  ...SPLIT,
  status: "held",
  factor: undefined,
  factorBasis: undefined,
} satisfies SeededCorporateAction
// The exchange's previous close over the cum close, each rounded to a tick.
const BY_CLOSE = {
  ...SPLIT,
  factor: 0.2008,
  factorBasis: "close",
} satisfies SeededCorporateAction

type Holding = readonly [
  name: string,
  shares: number | ReadonlyArray<readonly [custodian: string, shares: number]>,
  // % × 100.
  stake: number,
]
type Lists = Readonly<Record<string, ReadonlyArray<Holding>>>

const makeWorld = (actions: ReadonlyArray<SeededCorporateAction>) => {
  const holdings = memoryHoldingsDb()
  const archive = memoryArchiveDb()
  const totals = memoryBrokerTotalsDb()
  seedCorporateActions(archive, actions)
  const run = (sql: string, ...params: ReadonlyArray<string | number>) =>
    holdings.database.prepare(sql).run(...params)
  const accountsOf = (shares: Holding[1]) =>
    typeof shares === "number"
      ? [["PT HUB CUSTODIAN", shares] as const]
      : shares
  const parsed = `VALUES (?, 'sha', 1, '2027-01-05T00:00:00Z')`
  return {
    archive,
    layer: Layer.mergeAll(holdings.layer, archive.layer, totals.layer),
    // The above-5% lists of `code`, by day.
    days: (lists: Lists, code: string = CODE) => {
      for (const [date, held] of Object.entries(lists)) {
        run(`INSERT OR IGNORE INTO above_5_day ${parsed}`, date)
        held.forEach(([name, shares, stake], at) => {
          const accounts = accountsOf(shares)
          run(
            "INSERT INTO above_5_holder VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            date,
            code,
            at + 1,
            `${code} TBK`,
            name,
            name,
            accounts.reduce((sum, [, of]) => sum + of, 0),
            stake
          )
          accounts.forEach(([custodian, of], ordinal) =>
            run(
              `INSERT INTO above_5_account VALUES
                (?, ?, ?, ?, ?, ?, 'local', NULL, NULL, ?)`,
              date,
              code,
              at + 1,
              ordinal + 1,
              custodian,
              name,
              of
            )
          )
        })
      }
    },
    // The above-1% lists of `code`, by report date.
    months: (lists: Lists, code: string = CODE) => {
      for (const [date, held] of Object.entries(lists)) {
        run(`INSERT OR IGNORE INTO above_1_month ${parsed}`, date)
        held.forEach(([name, shares, stake], at) => {
          const total = accountsOf(shares).reduce((sum, [, of]) => sum + of, 0)
          run(
            `INSERT INTO above_1_holding VALUES
              (?, ?, ?, ?, ?, ?, NULL, 'ID', 'local', NULL, NULL, NULL, ?, 0, ?, ?)`,
            date,
            code,
            at + 1,
            `${code} TBK`,
            name,
            name,
            total,
            total,
            stake
          )
        })
      }
    },
    close: (date: string, close: number) =>
      writeBuiltDay(
        WibDate.make(date),
        {
          totals: [],
          candles: [
            {
              code: CODE,
              open: close,
              high: close,
              low: close,
              close,
              volume: 1,
              value: 1,
              trades: 1,
            },
          ],
          missingTrades: 0,
        },
        1,
        DateTime.makeUnsafe("2027-01-05T10:00:00Z")
      ).pipe(Effect.provide(totals.layer)),
  }
}

// What the parse runs' derive steps do: every stale period, oldest first.
const deriveDays = Effect.gen(function* () {
  const stale = yield* staleMoveDays()
  for (const day of stale) yield* deriveMoveDay(day)
  return stale
})
const deriveMonths = Effect.gen(function* () {
  const stale = yield* staleMoveMonths()
  for (const month of stale) yield* deriveMoveMonth(month)
  return stale
})

// The newest period's stored lines, by name.
const linesOf = (kind: "daily" | "monthly") =>
  Effect.map(
    investorTidesRead({ kind }),
    ({ lines }) =>
      new Map(
        lines.map(({ name, move, shareChange, trend }) => [
          name,
          [move, shareChange, trend.at(-1)],
        ])
      )
  )

const insider = insiderTab(CODE, undefined, {}, WibDate.make("2026-12-30"))

// 1,000 M old shares. SELLER sold 2.5 M new shares, LEAVER sold out, and
// STEADY never traded.
const MONTHS: Lists = {
  "2026-11-30": [
    ["STEADY", 90 * M, 900],
    ["SELLER", 40 * M, 400],
    ["LEAVER", 12 * M, 120],
  ],
  "2026-12-30": [
    ["STEADY", 450 * M, 900],
    ["SELLER", 197.5 * M, 395],
  ],
}

// The same split a day apart, with SELLER in two accounts, NEWER bought in,
// and MOVER's shares moved to another broker.
const BNI = "PT BNI SEKURITAS"
const MANDIRI = "PT MANDIRI SEKURITAS"
const DAYS: Lists = {
  "2026-12-18": [
    ["STEADY", 90 * M, 900],
    [
      "SELLER",
      [
        [BNI, 30 * M],
        [MANDIRI, 30 * M],
      ],
      600,
    ],
    ["LEAVER", 60 * M, 600],
    ["MOVER", [[BNI, 70 * M]], 700],
  ],
  "2026-12-21": [
    ["STEADY", 90 * M, 900],
    [
      "SELLER",
      [
        [BNI, 30 * M],
        [MANDIRI, 30 * M],
      ],
      600,
    ],
    ["LEAVER", 60 * M, 600],
    ["MOVER", [[BNI, 70 * M]], 700],
  ],
  "2026-12-22": [
    ["STEADY", 450 * M, 900],
    [
      "SELLER",
      [
        [BNI, 147.5 * M],
        [MANDIRI, 150 * M],
      ],
      595,
    ],
    ["NEWER", 260 * M, 520],
    ["MOVER", [[MANDIRI, 350 * M]], 700],
  ],
}

describe("a month's lines across a 1:5 split", () => {
  it.effect("count in new shares, and so does the month's tide", () =>
    Effect.gen(function* () {
      const world = makeWorld([SPLIT])
      world.months(MONTHS)
      yield* world.close("2026-12-30", 1_000)
      yield* Effect.gen(function* () {
        yield* deriveMonths
        assert.deepStrictEqual(
          yield* linesOf("monthly"),
          new Map([
            ["LEAVER", ["off list", -60 * M, "out"]],
            ["SELLER", ["down", -2.5 * M, -2.5 * M]],
          ])
        )
        // LEAVER's 1.2% counts only above the report's 1%.
        const { strip } = yield* investorTidesRead({ kind: "monthly" })
        assert.strictEqual(strip.at(-1)?.tide?.in, 0)
        assert.approximately(strip.at(-1)?.tide?.out ?? 0, -12.5 * M * 1_000, 1)
        // The Stock page's panel says the same.
        const panel = yield* majorHolders(
          (yield* stockPage(CODE)).majorHolders,
          "2026-12"
        )
        assert.deepStrictEqual(
          panel?.listed.map(({ name, change, shareChange, total }) => [
            name,
            change,
            shareChange,
            total,
          ]),
          [
            ["STEADY", "unchanged", 0, 450 * M],
            ["SELLER", "down", -2.5 * M, 197.5 * M],
          ]
        )
      }).pipe(Effect.provide(world.layer))
    })
  )

  it.effect("show no split in a later month's Trend", () =>
    Effect.gen(function* () {
      const world = makeWorld([SPLIT])
      world.months({
        ...MONTHS,
        "2027-01-29": [
          ["STEADY", 455 * M, 910],
          ["SELLER", 200 * M, 400],
        ],
      })
      yield* deriveMonths.pipe(Effect.provide(world.layer))
      const { lines } = yield* investorTidesRead({ kind: "monthly" }).pipe(
        Effect.provide(world.layer)
      )
      assert.deepStrictEqual(
        new Map(lines.map(({ name, trend }) => [name, trend])),
        new Map([
          ["STEADY", [null, 0, 5 * M]],
          ["SELLER", [null, -2.5 * M, 2.5 * M]],
        ])
      )
    })
  )

  for (const [why, action] of [
    ["held", HELD],
    ["applied by the closes' factor", BY_CLOSE],
  ] as const)
    it.effect(
      `store the move and no share change while the split is ${why}`,
      () =>
        Effect.gen(function* () {
          const world = makeWorld([action])
          world.months(MONTHS)
          yield* world.close("2026-12-30", 1_000)
          yield* Effect.gen(function* () {
            yield* deriveMonths
            assert.deepStrictEqual(
              yield* linesOf("monthly"),
              new Map([
                ["LEAVER", ["off list", undefined, "out"]],
                ["SELLER", ["down", undefined, null]],
              ])
            )
            const read = yield* investorTidesRead({ kind: "monthly" })
            const view = yield* investorTidesView(read)
            assert.deepStrictEqual<unknown>(
              view?.stocks.map(({ tide, untided, lines }) => [
                tide,
                untided,
                lines.map(({ value }) => value),
              ]),
              [[undefined, "split ratio unknown", [undefined, undefined]]]
            )
            assert.isUndefined(view?.tide)
            assert.isUndefined(read.strip.at(-1)?.tide)
          }).pipe(Effect.provide(world.layer))
        })
    )
})

describe("a day's lines across a 1:5 split", () => {
  it.effect("count in new shares, their accounts too", () =>
    Effect.gen(function* () {
      const world = makeWorld([SPLIT])
      world.days(DAYS)
      yield* Effect.gen(function* () {
        yield* deriveDays
        assert.deepStrictEqual(
          yield* linesOf("daily"),
          new Map<string, ReadonlyArray<unknown>>([
            ["LEAVER", ["off list", -300 * M, "out"]],
            ["MOVER", ["transfer", 0, "transfer"]],
            ["NEWER", ["new", 260 * M, "in"]],
            ["SELLER", ["down", -2.5 * M, -2.5 * M]],
          ])
        )
        const { lines } = yield* investorTidesRead({ kind: "daily" })
        assert.deepStrictEqual(
          lines.find(({ name }) => name === "SELLER")?.custodians,
          [BNI]
        )
        assert.strictEqual(
          lines.find(({ name }) => name === "MOVER")?.transfer?.shares,
          350 * M
        )
        const panel = yield* dailyHolders(
          (yield* stockPage(CODE)).dailyHolders,
          undefined
        )
        assert.deepStrictEqual(
          panel?.listed
            .find(({ name }) => name === "SELLER")
            ?.accounts.map(({ shareChange }) => shareChange),
          [0, -2.5 * M]
        )
      }).pipe(Effect.provide(world.layer))
    })
  )

  it.effect(
    "go by the percentage while the split is held, their shares and brokers unknown",
    () =>
      Effect.gen(function* () {
        const world = makeWorld([HELD])
        world.days(DAYS)
        yield* Effect.gen(function* () {
          yield* deriveDays
          assert.deepStrictEqual(
            yield* linesOf("daily"),
            new Map<string, ReadonlyArray<unknown>>([
              ["LEAVER", ["off list", undefined, "out"]],
              ["NEWER", ["new", 260 * M, "in"]],
              ["SELLER", ["down", undefined, null]],
            ])
          )
          const { lines } = yield* investorTidesRead({ kind: "daily" })
          assert.deepStrictEqual(
            lines.find(({ name }) => name === "SELLER")?.custodians,
            []
          )
          // KSEI's record on the Insider tab leaves a change nobody knows out.
          assert.deepStrictEqual(
            (yield* insider).changes.rows.map(({ holder }) => holder),
            ["NEWER"]
          )
        }).pipe(Effect.provide(world.layer))
      })
  )

  it.effect("keep a holder renamed on the day the new shares show", () =>
    Effect.gen(function* () {
      const world = makeWorld([SPLIT])
      world.days({
        "2026-12-21": [["OLD NAME", [[BNI, 90 * M]], 900]],
        "2026-12-22": [["NEW NAME", [[MANDIRI, 450 * M]], 900]],
      })
      const { lines } = yield* Effect.andThen(
        deriveDays,
        investorTidesRead({ kind: "daily" })
      ).pipe(Effect.provide(world.layer))
      assert.deepStrictEqual(
        lines.map(({ name, renamedFrom, move }) => [name, renamedFrom, move]),
        [["NEW NAME", "OLD NAME", "transfer"]]
      )
    })
  )

  // 10:1 leaves a part of a share, which KSEI's list can't hold.
  it.effect("take a rounded share of a reverse split for no trade", () =>
    Effect.gen(function* () {
      const world = makeWorld([
        {
          ...SPLIT,
          kind: "reverse_split",
          oldShares: 10,
          newShares: 1,
          factor: 10,
        },
      ])
      world.days({
        "2026-12-21": [
          [
            "ROUNDED",
            [
              [BNI, 90_000_007],
              [MANDIRI, 1_234_566],
            ],
            900,
          ],
        ],
        "2026-12-22": [
          [
            "ROUNDED",
            [
              [BNI, 9_000_000],
              [MANDIRI, 123_456],
            ],
            // Its % rounds the other way.
            901,
          ],
        ],
      })
      yield* Effect.gen(function* () {
        yield* deriveDays
        assert.deepStrictEqual(yield* linesOf("daily"), new Map())
        const panel = yield* dailyHolders(
          (yield* stockPage(CODE)).dailyHolders,
          undefined
        )
        assert.deepStrictEqual(
          panel?.listed.map(({ move, shareChange, trend }) => [
            move,
            shareChange,
            trend,
          ]),
          [["unchanged", 0, [null, 0]]]
        )
      }).pipe(Effect.provide(world.layer))
    })
  )
})

describe("the lines stored before a split is known", () => {
  it.effect(
    "are worked out again by the next run, from the first list with the new shares on",
    () =>
      Effect.gen(function* () {
        const world = makeWorld([])
        world.days(DAYS)
        world.months(MONTHS)
        const { database } = world.archive
        yield* Effect.gen(function* () {
          assert.lengthOf(yield* deriveDays, 3)
          assert.lengthOf(yield* deriveMonths, 2)
          const seller = Effect.gen(function* () {
            const days = yield* deriveDays
            const months = yield* deriveMonths
            const change = [
              (yield* linesOf("daily")).get("SELLER")?.[1],
              (yield* linesOf("monthly")).get("SELLER")?.[1],
            ]
            return { days: [...days, ...months], change }
          })
          const again = ["2026-12-22", "2026-12-30"].map((date) =>
            WibDate.make(date)
          )
          // Stored, held.
          seedCorporateActions(world.archive, [HELD])
          assert.deepStrictEqual(yield* seller, {
            days: again,
            change: [undefined, undefined],
          })
          // Applied by hand, by terms that are then corrected.
          database.exec(
            "UPDATE corporate_action SET status = 'applied', factor = 0.25, factor_basis = 'terms'"
          )
          assert.deepStrictEqual(yield* seller, {
            days: again,
            change: [57.5 * M, 37.5 * M],
          })
          database.exec("UPDATE corporate_action SET factor = 0.2")
          assert.deepStrictEqual(yield* seller, {
            days: again,
            change: [-2.5 * M, -2.5 * M],
          })
          // Nothing left to do, and a split no list counts yet is nothing.
          seedCorporateActions(world.archive, [
            { ...SPLIT, exDate: "2026-12-30" },
          ])
          assert.deepStrictEqual((yield* seller).days, [])
        }).pipe(Effect.provide(world.layer))
      })
  )

  it.effect(
    "stand, none taking their place, while the splits can't be read",
    () =>
      Effect.gen(function* () {
        const world = makeWorld([SPLIT])
        world.days(DAYS)
        yield* Effect.gen(function* () {
          yield* deriveDays
          world.archive.database.exec(
            "UPDATE corporate_action SET factor = 0.25"
          )
          world.archive.failBatch = () => true
          const day = WibDate.make("2026-12-22")
          const failed = yield* Effect.flip(deriveMoveDay(day))
          assert.strictEqual(failed._tag, "ArchiveDbError")
          assert.strictEqual(
            (yield* linesOf("daily")).get("SELLER")?.[1],
            -2.5 * M
          )
          world.archive.failBatch = undefined
          assert.deepStrictEqual(yield* deriveDays, [day])
        }).pipe(Effect.provide(world.layer))
      })
  )
})

describe("a holder of several blocks on Investor Harbor", () => {
  const blocks = (sold: number): Lists => ({
    "2026-12-21": [
      ["BUDI SANTOSO", [[BNI, 84 * M]], 700],
      ["BUDI SANTOSO", [[MANDIRI, 72 * M]], 600],
    ],
    "2026-12-22": [
      ["BUDI SANTOSO", [[BNI, 420 * M]], 700],
      ["BUDI SANTOSO", [[MANDIRI, 360 * M - sold]], 600 - sold / 500_000],
    ],
  })
  const moveOf = Effect.fnUntraced(function* (
    action: SeededCorporateAction,
    sold: number
  ) {
    const world = makeWorld([action])
    world.days(blocks(sold))
    const read = yield* investorHarborRead(
      { focus: { kind: "stock", code: CODE } },
      WibDate.make("2026-12-22")
    ).pipe(Effect.provide(world.layer))
    return read.links[0]?.move
  })

  it.effect("moves in new shares", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* moveOf(SPLIT, 2.5 * M), {
        kind: "down",
        shareChange: -2.5 * M,
        percentageChange: -5,
      })
      assert.isUndefined(yield* moveOf(SPLIT, 0))
    })
  )

  it.effect("moves by its percentage alone while the split is held", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* moveOf(HELD, 2.5 * M), {
        kind: "down",
        shareChange: undefined,
        percentageChange: -5,
      })
      assert.isUndefined(yield* moveOf(HELD, 0))
    })
  )
})

describe("a KSEI move of the split's day", () => {
  it.effect(
    "counts in new shares, its holding found among two of one name and percentage",
    () =>
      Effect.gen(function* () {
        const world = makeWorld([SPLIT])
        world.days({
          "2026-12-21": [
            ["SITI RAHAYU", [[BNI, 60 * M]], 600],
            ["SITI RAHAYU", [[MANDIRI, 59.55 * M]], 596],
          ],
          "2026-12-22": [
            ["SITI RAHAYU", [[BNI, 297.5 * M]], 595],
            ["SITI RAHAYU", [[MANDIRI, 297.6 * M]], 595],
          ],
        })
        const tab = yield* Effect.andThen(deriveDays, insider).pipe(
          Effect.provide(world.layer)
        )
        assert.deepStrictEqual(
          tab.changes.rows
            .map((row) =>
              row.kind === "ksei"
                ? [row.sharesBefore, row.sharesAfter, row.netChange]
                : []
            )
            .sort(([, a = 0], [, b = 0]) => a - b),
          [
            [300 * M, 297.5 * M, -2.5 * M],
            [297.75 * M, 297.6 * M, -0.15 * M],
          ]
        )
      })
  )
})

// SPMA's 100:30: IDX's previous close went from 222 to 171 on the ex-date,
// while KSEI's lists counted the old shares until the payout day.
describe("bonus shares, paid out three weeks after their ex-date", () => {
  const BONUS = {
    code: CODE,
    kind: "bonus",
    exDate: "2026-07-09",
    paidOn: "2026-07-30",
    oldShares: 100,
    newShares: 30,
    status: "applied",
    factor: 1 / 1.3,
    factorBasis: "terms",
  } satisfies SeededCorporateAction
  const HELD_BONUS = {
    ...BONUS,
    status: "held",
    factor: undefined,
    factorBasis: undefined,
  } satisfies SeededCorporateAction
  const LISTS: Lists = {
    "2026-07-08": [
      ["STEADY", 100 * M, 1_000],
      ["SELLER", 200 * M, 2_000],
    ],
    "2026-07-09": [
      ["STEADY", 100 * M, 1_000],
      ["SELLER", 200 * M, 2_000],
    ],
    "2026-07-29": [
      ["STEADY", 100 * M, 1_000],
      ["SELLER", 200 * M, 2_000],
    ],
    // SELLER sells 13 M new shares as they come.
    "2026-07-30": [
      ["STEADY", 130 * M, 1_000],
      ["SELLER", 247 * M, 1_900],
    ],
  }
  const CLOSES = {
    "2026-07-08": 222,
    "2026-07-09": 171,
    "2026-07-29": 171,
    "2026-07-30": 171,
  }
  const spma = Effect.fnUntraced(function* (action: SeededCorporateAction) {
    const world = makeWorld([action])
    world.days(LISTS)
    for (const [date, close] of Object.entries(CLOSES))
      yield* world.close(date, close)
    yield* deriveDays.pipe(Effect.provide(world.layer))
    return {
      lines: yield* linesOf("daily").pipe(Effect.provide(world.layer)),
      // STEADY's and SELLER's worth on each list's day, in Rp bn.
      worth: yield* Effect.forEach(Object.keys(CLOSES), (date) =>
        investorHarborRead(
          { focus: { kind: "stock", code: CODE } },
          WibDate.make(date)
        ).pipe(
          Effect.flatMap(investorHarborView),
          Effect.map(({ focus }) => {
            const value = focus?.bands.find(({ band }) => band === "5%")?.value
            return value && Math.round(value.sum / 1e8) / 10
          }),
          Effect.provide(world.layer)
        )
      ),
    }
  })

  it.effect(
    "leave a stake's worth alone on the ex-date and are no buying",
    () =>
      Effect.gen(function* () {
        const { lines, worth } = yield* spma(BONUS)
        // 300 M × 222, then 390 M × 171 until SELLER's 13 M are gone.
        assert.deepStrictEqual(worth, [66.6, 66.7, 66.7, 64.5])
        assert.deepStrictEqual(
          lines,
          new Map([["SELLER", ["down", -13 * M, -13 * M]]])
        )
      })
  )

  it.effect("have no worth and no share change while held", () =>
    Effect.gen(function* () {
      const { lines, worth } = yield* spma(HELD_BONUS)
      assert.deepStrictEqual(worth, [66.6, undefined, undefined, 64.5])
      assert.deepStrictEqual(
        lines,
        new Map([["SELLER", ["down", undefined, null]]])
      )
    })
  )
})

// Days in a row while most splits fall, then weeks apart: a split shows between
// neighbours and between lists far apart, several of them at once too.
const LISTS = [
  "2026-10-01",
  "2026-10-06",
  "2026-10-07",
  "2026-10-08",
  "2026-10-09",
  "2026-10-12",
  "2026-10-13",
  "2026-10-14",
  "2026-10-30",
  "2026-11-13",
  "2026-11-30",
  "2026-12-15",
  "2026-12-30",
  "2027-01-04",
  "2027-01-29",
]
const STOCKS = 150

// Each stock is a history of its own (split-history.ts) with one holder, who
// trades on some days. The lists hold its shares as KSEI counts them that day.
describe("every change between two lists", () => {
  it.effect(
    "is what the holder traded since, in the newer list's shares, or unknown across a held split",
    () =>
      Effect.gen(function* () {
        const met = { plain: 0, split: 0, held: 0, several: 0 }
        const expected = new Map<
          string,
          ReadonlyArray<readonly [string | undefined, number | undefined]>
        >()
        const actions: Array<SeededCorporateAction> = []
        const world = makeWorld([])
        for (let seed = 1; seed <= STOCKS; seed++) {
          const code = `S${String(seed).padStart(3, "0")}`
          const { splits, days } = history(seed)
          for (const [exDate, { times, held, paidOn }] of splits)
            actions.push({
              code,
              ...(paidOn === null
                ? {
                    kind: times > 1 ? "split" : "reverse_split",
                    oldShares: 1,
                    newShares: times,
                  }
                : {
                    kind: "bonus",
                    oldShares: 10,
                    newShares: Math.round((times - 1) * 10),
                    paidOn,
                  }),
              exDate,
              status: held ? "held" : "applied",
              factor: held ? undefined : 1 / times,
              factorBasis: held ? undefined : "terms",
            })
          const pick = random(seed + 20_000)
          // What one of the first day's shares is on a list's day.
          const timesOn = (date: string) =>
            (days.get(date)?.listed ?? 0) / 1_000_000
          // Held in the first day's shares, of 1,000 M, in whole 0.01%.
          let hundredths = 1_000
          let before: string | undefined
          const lists: Record<string, ReadonlyArray<Holding>> = {}
          const changes: Array<
            readonly [string | undefined, number | undefined]
          > = []
          for (const date of LISTS) {
            const traded = pick() < 0.4 ? 0 : Math.floor(pick() * 60) - 30
            hundredths += traded
            const times = timesOn(date)
            lists[date] = [
              ["HOLDER", Math.round(hundredths * 100_000 * times), hundredths],
            ]
            const was = before && days.get(before)
            const between = [...(days.get(date)?.counted ?? [])].filter(
              (exDate) => was && !was.counted.has(exDate)
            )
            const held = between.some((exDate) => splits.get(exDate)?.held)
            changes.push([
              traded > 0 ? "up" : traded < 0 ? "down" : undefined,
              held ? undefined : Math.round(traded * 100_000 * times),
            ])
            if (was) {
              if (held) met.held += 1
              else met[between.length > 0 ? "split" : "plain"] += 1
              if (between.length > 1) met.several += 1
            }
            before = date
          }
          world.days(lists, code)
          world.months(lists, code)
          expected.set(code, changes)
        }
        seedCorporateActions(world.archive, actions)
        const wrong: Array<string> = []
        yield* Effect.gen(function* () {
          yield* deriveDays
          yield* deriveMonths
          for (const [at, list] of LISTS.entries()) {
            if (at === 0) continue
            const day = WibDate.make(list)
            const { lines } = yield* investorTidesRead({ kind: "daily", day })
            const stored = new Map<string, (typeof lines)[number]>(
              lines.map((line) => [line.code, line])
            )
            for (const [code, changes] of expected) {
              const [move, change] = changes[at] ?? []
              const line = stored.get(code)
              if (line?.move !== move || (line && line.shareChange !== change))
                wrong.push(
                  `${code} on ${list}: ${line?.move} ${line?.shareChange}, not ${move} ${change}`
                )
            }
          }
          // The newest month's Trend holds every list's change.
          for (const kind of ["daily", "monthly"] as const) {
            const { lines } = yield* investorTidesRead({ kind })
            for (const { code, trend } of lines) {
              const right = expected
                .get(code)
                ?.map(([move, change], at) =>
                  at === 0 || (change === undefined && move !== undefined)
                    ? null
                    : change
                )
              // One who didn't trade across a held split has 0 or none.
              const same = trend.every(
                (cell, at) => (cell ?? 0) === (right?.[at] ?? 0)
              )
              if (!same || trend.length !== LISTS.length)
                wrong.push(`${code}'s ${kind} Trend: ${trend.join()}`)
            }
          }
        }).pipe(Effect.provide(world.layer))
        assert.deepStrictEqual(wrong.slice(0, 5), [])
        for (const count of [met.plain, met.split, met.held])
          assert.isAbove(count, 40)
        assert.isAbove(met.several, 10)
      }),
    { timeout: 20_000 }
  )
})
