// The brokers of a filed row and of its transactions at the Insider tab's read
// (spec apinrdw/kumora#1177, tickets #1179 and #1180), from the answers real
// inferred broker runs store: reported over inferred, each reason none is
// named, the row's order and count, an answer no longer current, and the rows
// the broker filter keeps by them (ticket #1183).
import { assert, describe, it } from "@effect/vitest"
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect, Layer } from "effect"

import { holderKey } from "@/server/holdings/holder-key"
import type { InsiderFilter } from "@/domain/ownership-changes"
import { insiderTab } from "@/server/ownership-changes/insider-tab"
import { stockOwnershipChanges } from "@/server/ownership-changes/stock-page"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { type Trade, world } from "../inferred-brokers/world.ts"

const CUAN = StockCode.make("CUAN")

// Tuesday to Friday; two trading days before the 17th is the 15th.
const [TUE, WED, THU, FRI] = [
  "2026-12-15",
  "2026-12-16",
  "2026-12-17",
  "2026-12-18",
] as const

// 10 lots at 500 bought through `broker`.
const bought = (broker: string, lots = 10): Trade => [
  "CUAN",
  broker,
  "ZP",
  500,
  lots,
]

// The first holder's move in KSEI's record.
const ksei = (
  stage: ReturnType<typeof world>,
  day: string,
  change: number,
  ...through: ReadonlyArray<string>
) =>
  stage.holdings.database
    .prepare(
      "INSERT INTO above_5_move (data_date, stock_code, holder, issuer_name, " +
        "name, aliases, move, through, share_change, stake_before, " +
        "stake_now, trend) VALUES (?, 'CUAN', ?, 'Issuer', 'Holder 1', '[]', " +
        "?, ?, ?, 600, 650, '[]')"
    )
    .run(
      day,
      `${Effect.runSync(holderKey("Holder 1"))}#1`,
      change < 0 ? "down" : "up",
      JSON.stringify(through),
      change
    )

const CC = "MANDIRI SEKURITAS"
const SQ = "BCA SEKURITAS"

const reads = (stage: ReturnType<typeof world>) =>
  Layer.mergeAll(
    stage.holdings.layer,
    stage.brokerTotals.layer,
    memoryArchiveDb().layer
  )

const readOf = (stage: ReturnType<typeof world>, filter: InsiderFilter) =>
  stockOwnershipChanges(CUAN, undefined, filter).pipe(
    Effect.provide(reads(stage))
  )

// Each row's Brokers cell, then its transactions' brokers. An inferred one has
// its `~`, and `@` the day it was matched on when that isn't the filed day.
const shown = (stage: ReturnType<typeof world>, filter: InsiderFilter = {}) =>
  readOf(stage, filter).pipe(
    Effect.map(({ rows }) =>
      rows
        .flatMap((row) => (row.kind === "filed" ? [row] : []))
        .map(({ brokers, transactions }) => ({
          row: [
            ...brokers.brokers.map(({ broker, inferred }) =>
              inferred === undefined
                ? broker
                : `~${broker}${inferred.otherDays.map((each) => `@${each.day}:${each.matchedDay}`).join("")}`
            ),
            `${brokers.named}/${brokers.days}`,
            ...brokers.reasons,
          ].join(" "),
          each: transactions.map(({ day, broker }) =>
            broker === undefined
              ? "—"
              : broker._tag === "Reported"
                ? broker.brokers.join(" ")
                : broker._tag === "Unnamed"
                  ? broker.reason
                  : `~${broker.broker}${broker.matchedDay === day ? "" : `@${broker.matchedDay}`}`
          ),
        }))
    )
  )

// The first and last day of each broker of the one row.
const spans = (stage: ReturnType<typeof world>) =>
  Effect.map(readOf(stage, {}), ({ rows: [row] }) =>
    row?.kind === "filed"
      ? row.brokers.brokers.map(
          ({ broker, first, last }) => `${broker} ${first} ${last}`
        )
      : undefined
  )

describe("an Insider tab row's brokers", () => {
  it.effect("are inferred where one alone fits, else say why none is", () =>
    Effect.gen(function* () {
      const stage = world()
      yield* stage.build(TUE, [bought("YP"), bought("CC", 3)])
      yield* stage.build(WED, [bought("YP", 20), bought("CC", 20)])
      yield* stage.build(THU, [bought("PD", 2)])
      yield* stage.file("A", "CUAN", [
        [
          ["buy", 400, 500, TUE],
          ["buy", 600, 500, TUE],
          ["buy", 1_000, 500, WED],
          ["buy", 70_000, 500, THU],
          ["buy", 1_000, 500, FRI],
          ["other", 1_000, 500, TUE],
          ["buy", 1_000, 500, null],
        ],
      ])
      yield* stage.run
      // Built once the run is done.
      yield* stage.build(FRI, [bought("YP")])
      yield* stage.file("B", "CUAN", [[["sell", 1_000, 500, "2026-01-05"]]])
      assert.deepStrictEqual(yield* shown(stage), [
        { row: "0/1 no-data", each: ["no-data"] },
        {
          row: "~YP 1/4 several none not-matched",
          each: ["~YP", "~YP", "several", "none", "not-matched", "—", "—"],
        },
      ])
    })
  )

  it.effect(
    "name the day matched where the ownership change states the settlement day",
    () =>
      Effect.gen(function* () {
        const stage = world()
        yield* stage.build(TUE, [bought("YP")])
        yield* stage.build(THU, [bought("PD", 2)])
        yield* stage.file("A", "CUAN", [[["buy", 1_000, 500, THU]]])
        yield* stage.run
        assert.deepStrictEqual(yield* shown(stage), [
          { row: `~YP@${THU}:${TUE} 1/1`, each: [`~YP@${TUE}`] },
        ])
        assert.deepStrictEqual(yield* spans(stage), [`YP ${TUE} ${TUE}`])
        // Another build of the earlier day alone.
        yield* stage.build(TUE, [bought("YP")], "2026-12-20T09:00:00.000Z")
        assert.deepStrictEqual(yield* shown(stage), [
          { row: "0/1 not-matched", each: ["not-matched"] },
        ])
        // Not the filed day's: the earlier one is a gap again.
        stage.brokerTotals.database
          .prepare("DELETE FROM built_days WHERE day = ?")
          .run(TUE)
        assert.deepStrictEqual(yield* shown(stage), [
          { row: "0/1 not-matched", each: ["not-matched"] },
        ])
      })
  )

  it.effect(
    "go by the filed day alone where it has no broker data, or its earlier day has none",
    () =>
      Effect.gen(function* () {
        const stage = world()
        yield* stage.build(TUE, [bought("YP")])
        yield* stage.file("A", "CUAN", [[["buy", 1_000, 500, THU]]])
        yield* stage.run
        assert.deepStrictEqual(yield* shown(stage), [
          { row: "0/1 no-data", each: ["no-data"] },
        ])
        const other = world()
        yield* other.build(THU, [bought("PD", 2)])
        yield* other.file("A", "CUAN", [[["buy", 1_000, 500, THU]]])
        yield* other.run
        assert.deepStrictEqual(yield* shown(other), [
          { row: "0/1 none", each: ["none"] },
        ])
        // Its first build.
        yield* other.build(TUE, [bought("YP")])
        assert.deepStrictEqual(yield* shown(other), [
          { row: "0/1 not-matched", each: ["not-matched"] },
        ])
      })
  )

  it.effect(
    "leave out an answer from another read of the ownership change, build of the day or version of the rule, until matched again",
    () =>
      Effect.gen(function* () {
        const named = [{ row: "~YP 1/1", each: ["~YP"] }]
        const stale = [{ row: "0/1 not-matched", each: ["not-matched"] }]
        const stage = world()
        const file = (parsedAt?: string) =>
          stage.file("A", "CUAN", [[["buy", 1_000, 500, TUE]]], parsedAt)
        const goesStale = Effect.fnUntraced(function* (
          change: Effect.Effect<unknown, unknown>
        ) {
          yield* stage.run
          assert.deepStrictEqual(yield* shown(stage), named)
          yield* change
          assert.deepStrictEqual(yield* shown(stage), stale)
        })
        const sql = (text: string) =>
          Effect.sync(() => stage.holdings.database.exec(text))
        yield* stage.build(TUE, [bought("YP")])
        yield* file()
        yield* goesStale(file("2026-12-21T14:00:00.000Z"))
        // Were the old answer left behind.
        yield* goesStale(sql("UPDATE ownership_change SET parsed_at = 'later'"))
        yield* goesStale(
          stage.build(TUE, [bought("YP")], "2026-12-22T08:00:00.000Z")
        )
        yield* goesStale(
          sql(
            "UPDATE inferred_broker_match SET rule_version = rule_version - 1"
          )
        )
        yield* stage.run
        assert.deepStrictEqual(yield* shown(stage), named)
      })
  )

  it.effect(
    "are the reported one over an inferred one, and once on the row, plain, where one day has each",
    () =>
      Effect.gen(function* () {
        const stage = world()
        yield* stage.build(TUE, [bought("YP")])
        yield* stage.build(WED, [bought("CC", 20)])
        yield* stage.file("A", "CUAN", [
          [
            ["buy", 1_000, 500, TUE],
            ["buy", 2_000, 500, WED],
          ],
        ])
        yield* stage.run
        assert.deepStrictEqual(yield* shown(stage), [
          { row: "~CC ~YP 2/2", each: ["~YP", "~CC"] },
        ])
        ksei(stage, THU, 1_000, CC)
        assert.deepStrictEqual(yield* shown(stage), [
          { row: "CC 2/2", each: ["CC", "~CC"] },
        ])
        // The day KSEI reports it for and the one it is inferred on.
        assert.deepStrictEqual(yield* spans(stage), [`CC ${TUE} ${WED}`])
      })
  )

  it.effect(
    "are listed most lots first, reported and inferred together, a day's buys and sells apart",
    () =>
      Effect.gen(function* () {
        const stage = world()
        yield* stage.build(TUE, [bought("YP", 30)])
        yield* stage.build(WED, [bought("PD", 10), bought("XL", 1)])
        yield* stage.build(THU, [
          bought("PD", 25),
          ["CUAN", "ZP", "AK", 500, 40],
        ])
        yield* stage.build(FRI, [bought("PD", 1)])
        yield* stage.file("A", "CUAN", [
          [
            ["buy", 2_000, 500, FRI],
            ["buy", 3_000, 500, TUE],
            ["buy", 1_000, 500, WED],
            ["buy", 2_500, 500, THU],
            ["sell", 4_000, 500, THU],
            // No broker sold them.
            ["sell", 500_000, 500, WED],
          ],
        ])
        yield* stage.run
        ksei(stage, FRI, 2_000, SQ, "PT BANK CONTOH")
        assert.deepStrictEqual(yield* shown(stage), [
          {
            row: "~AK ~PD ~YP SQ custodian 5/6 none",
            each: ["SQ custodian", "~YP", "~PD", "~PD", "~AK", "none"],
          },
        ])
        assert.deepStrictEqual(yield* spans(stage), [
          `AK ${THU} ${THU}`,
          `PD ${WED} ${THU}`,
          `YP ${TUE} ${TUE}`,
          `SQ ${FRI} ${FRI}`,
          `custodian ${FRI} ${FRI}`,
        ])
      })
  )

  it.effect(
    "keep KSEI's where it can't tell them apart by day, whose days count, and no inferred one it doesn't name",
    () =>
      Effect.gen(function* () {
        // The whole total agrees with two moves through two brokers.
        const whole = world()
        yield* whole.build(TUE, [bought("YP")])
        yield* whole.build(WED, [bought("CC", 20)])
        yield* whole.file("A", "CUAN", [
          [
            ["buy", 1_000, 500, TUE],
            ["buy", 2_000, 500, WED],
            ["buy", 500, 500, THU],
          ],
        ])
        yield* whole.run
        ksei(whole, THU, 1_700, SQ)
        ksei(whole, FRI, 1_800, CC)
        assert.deepStrictEqual(yield* shown(whole), [
          { row: "CC SQ 3/3", each: ["several", "~CC", "no-data"] },
        ])
        // KSEI's went through some of the row's days, not told which.
        assert.deepStrictEqual(yield* spans(whole), [
          `CC ${TUE} ${THU}`,
          `SQ ${TUE} ${THU}`,
        ])
        // One day agrees with both, and has the earlier; the other with none.
        const day = world()
        yield* day.file("A", "CUAN", [
          [
            ["buy", 1_000, 500, TUE],
            ["buy", 3_000, 500, FRI],
          ],
        ])
        ksei(day, WED, 1_000, SQ)
        ksei(day, THU, 1_000, CC)
        assert.deepStrictEqual(yield* shown(day), [
          { row: "SQ 1/2 no-data", each: ["SQ", "no-data"] },
        ])
      })
  )

  it.effect(
    "keep an inferred one where KSEI's record leaves a broker it can't tell by day open",
    () =>
      Effect.gen(function* () {
        const throughOn = Effect.fnUntraced(function* (
          ...first: ReadonlyArray<string>
        ) {
          const stage = world()
          yield* stage.build(TUE, [bought("YP")])
          yield* stage.file("A", "CUAN", [
            [
              ["buy", 1_000, 500, TUE],
              ["buy", 2_000, 500, WED],
            ],
          ])
          yield* stage.run
          ksei(stage, THU, 1_700, ...first)
          ksei(stage, FRI, 1_300, CC)
          return yield* shown(stage)
        })
        // A bank's client trades through any broker.
        assert.deepStrictEqual(yield* throughOn("PT BANK CONTOH"), [
          { row: "custodian CC ~YP 2/2", each: ["~YP", "no-data"] },
        ])
        // A move whose accounts aren't known.
        assert.deepStrictEqual(yield* throughOn(), [
          { row: "CC ~YP 2/2", each: ["~YP", "no-data"] },
        ])
        assert.deepStrictEqual(yield* throughOn(SQ), [
          { row: "SQ CC 2/2", each: ["several", "no-data"] },
        ])
      })
  )

  it.effect("keep KSEI's on a row with no trade of its own to match", () =>
    Effect.gen(function* () {
      const stage = world()
      yield* stage.file("A", "CUAN", [[["other", 1_000, null, TUE]]])
      stage.holdings.database.exec(
        "UPDATE ownership_change_holder SET shares_after = 9000"
      )
      ksei(stage, WED, 9_000, CC)
      stage.holdings.database.exec("UPDATE above_5_move SET move = 'new'")
      assert.deepStrictEqual(yield* shown(stage), [
        { row: "CC 0/0", each: ["—"] },
      ])
      // KSEI's own day: the row has no trade's.
      assert.deepStrictEqual(yield* spans(stage), [`CC ${WED} ${WED}`])
    })
  )

  it.effect("are each holder's own in an ownership change of two", () =>
    Effect.gen(function* () {
      const stage = world()
      yield* stage.build(TUE, [bought("YP"), bought("PD", 25)])
      yield* stage.file("A", "CUAN", [
        [["buy", 1_000, 500, TUE]],
        [["buy", 2_500, 500, TUE]],
      ])
      yield* stage.run
      assert.deepStrictEqual(yield* shown(stage), [
        { row: "~YP 1/1", each: ["~YP"] },
        { row: "~PD 1/1", each: ["~PD"] },
      ])
    })
  )
})

describe("the whole tab", () => {
  it.effect("says which days Broker inventory can show by today", () =>
    Effect.gen(function* () {
      const stage = world()
      const built = () =>
        insiderTab(CUAN, undefined, {}, WibDate.make(THU)).pipe(
          Effect.provide(reads(stage)),
          Effect.map((tab) => tab.built)
        )
      assert.deepStrictEqual(yield* built(), { earliest: null, newest: null })
      yield* stage.build(TUE, [bought("YP")])
      yield* stage.build(THU, [bought("YP")])
      yield* stage.build(FRI, [bought("YP")])
      assert.deepStrictEqual(yield* built(), {
        earliest: WibDate.make(TUE),
        newest: WibDate.make(THU),
      })
    })
  )
})

describe("the broker filter", () => {
  const by = (broker: string) => ({ broker: BrokerCode.make(broker) })
  // The brokers offered, and the Brokers cell of each row kept for each.
  const kept = Effect.fnUntraced(function* (
    stage: ReturnType<typeof world>,
    ...brokers: ReadonlyArray<string>
  ) {
    const rows: Record<string, ReadonlyArray<string>> = {}
    for (const broker of brokers)
      rows[broker] = (yield* shown(stage, by(broker))).map(({ row }) => row)
    return { offered: (yield* readOf(stage, {})).brokers, rows }
  })

  it.effect(
    "keeps the rows whose cell lists the broker, inferred on any of its days, with all their brokers",
    () =>
      Effect.gen(function* () {
        const stage = world()
        yield* stage.build(TUE, [bought("YP"), bought("PD", 25)])
        yield* stage.build(WED, [bought("CC", 20)])
        yield* stage.file("A", "CUAN", [
          [
            ["buy", 1_000, 500, TUE],
            ["buy", 2_000, 500, WED],
          ],
          [["buy", 2_500, 500, TUE]],
          [["buy", 90_000, 500, TUE]],
        ])
        // Another stock's.
        yield* stage.file("B", "BREN", [[["buy", 1_000, 500, TUE]]])
        yield* stage.run
        assert.deepStrictEqual(yield* kept(stage, "YP", "CC", "PD", "AK"), {
          offered: ["CC", "PD", "YP"].map((code) => BrokerCode.make(code)),
          rows: {
            YP: ["~CC ~YP 2/2"],
            CC: ["~CC ~YP 2/2"],
            PD: ["~PD 1/1"],
            AK: [],
          },
        })
      })
  )

  it.effect(
    "keeps a row whose inferred broker a reported one overrides only under the reported one, and offers no other",
    () =>
      Effect.gen(function* () {
        const stage = world()
        yield* stage.build(TUE, [bought("YP")])
        yield* stage.file("A", "CUAN", [[["buy", 1_000, 500, TUE]]])
        yield* stage.run
        assert.deepStrictEqual((yield* kept(stage, "YP")).rows, {
          YP: ["~YP 1/1"],
        })
        ksei(stage, THU, 1_000, CC, "PT BANK CONTOH")
        assert.deepStrictEqual(yield* kept(stage, "YP", "CC"), {
          offered: [BrokerCode.make("CC")],
          rows: { YP: [], CC: ["CC custodian 1/1"] },
        })
      })
  )

  it.effect(
    "keeps a row by each broker KSEI's record can't tell apart by day, and by no inferred one it doesn't name",
    () =>
      Effect.gen(function* () {
        const stage = world()
        yield* stage.build(TUE, [bought("YP")])
        yield* stage.file("A", "CUAN", [
          [
            ["buy", 1_000, 500, TUE],
            ["buy", 2_000, 500, WED],
          ],
        ])
        yield* stage.run
        ksei(stage, THU, 1_700, SQ)
        ksei(stage, FRI, 1_300, CC)
        assert.deepStrictEqual(yield* kept(stage, "CC", "SQ", "YP"), {
          offered: ["CC", "SQ"].map((code) => BrokerCode.make(code)),
          rows: { CC: ["SQ CC 2/2"], SQ: ["SQ CC 2/2"], YP: [] },
        })
      })
  )

  it.effect("keeps and offers none by an answer no longer current", () =>
    Effect.gen(function* () {
      const stage = world()
      yield* stage.build(TUE, [bought("YP")])
      yield* stage.file("A", "CUAN", [[["buy", 1_000, 500, TUE]]])
      yield* stage.run
      yield* stage.build(TUE, [bought("YP")], "2026-12-22T08:00:00.000Z")
      assert.deepStrictEqual(yield* kept(stage, "YP"), {
        offered: [],
        rows: { YP: [] },
      })
    })
  )
})
