// What an inferred broker run reads and writes, in memory: ownership changes
// stored as a parse run stores them, days built in the broker totals, and
// each day's trades behind the bindings the run reads them through. A day is
// hot unless `cold` holds it; `asks` lists each ask of a day's object, and an
// object of a day in `failing` answers 500.
import type { RunningTrade } from "@workspace/relay"
import {
  BrokerCode,
  encodeRecordedDay,
  SHARES_PER_LOT,
  StockCode,
  WibDate,
} from "@workspace/relay"
import { WorkerEnv } from "@workspace/server"
import { DateTime, Effect, Layer } from "effect"

import { RunId } from "@/server/archive/run"
import { type BrokerTotal, writeBuiltDay } from "@/server/broker-totals/db"
import { BROKER_TOTALS_VERSION } from "@/server/broker-totals/version"
import { DisclosureKey } from "@/server/disclosures/key"
import { recordedDayTrades } from "@/server/inferred-brokers/day-trades"
import { inferredBrokerRun } from "@/server/inferred-brokers/match-run"
import type { CodedTradeRow } from "@/server/market-live/coded-trades"
import { storeChange } from "@/server/ownership-changes/store"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { localSteps } from "../archive/local-steps.ts"
import { INFERRED_BROKER_MATCH, storedRun } from "../archive/runs.ts"
import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import { memoryHoldingsDb } from "../holdings/memory-holdings-db.ts"
import { memoryDayBucket } from "../market-live/memory-day-bucket.ts"

// A trade: its buyer, seller, price and lots, on the regular board.
export type Trade = readonly [
  code: string,
  buyer: string,
  seller: string,
  price: number,
  lots: number,
  board?: RunningTrade["board"],
]

// One side a holder filed: shares, price and day.
type Filed = readonly [
  kind: "buy" | "sell" | "other",
  shares: number | null,
  price: number | null,
  date: string | null,
]

const totalsOf = (trades: ReadonlyArray<Trade>) => {
  const totals = new Map<string, BrokerTotal>()
  const count = (
    code: string,
    broker: string,
    side: "buy" | "sell",
    lots: number,
    value: number
  ) => {
    const key = `${code} ${broker}`
    const held = totals.get(key) ?? {
      code: StockCode.make(code),
      broker: BrokerCode.make(broker),
      investorType: "D",
      buyLots: 0,
      buyValue: 0,
      sellLots: 0,
      sellValue: 0,
      buyFreq: 0,
      sellFreq: 0,
    }
    totals.set(key, {
      ...held,
      [`${side}Lots`]: held[`${side}Lots`] + lots,
      [`${side}Value`]: held[`${side}Value`] + value,
      [`${side}Freq`]: held[`${side}Freq`] + 1,
    })
  }
  for (const [code, buyer, seller, price, lots, board = "RG"] of trades) {
    if (board !== "RG") continue
    const value = price * lots * SHARES_PER_LOT
    count(code, buyer, "buy", lots, value)
    count(code, seller, "sell", lots, value)
  }
  return [...totals.values()]
}

const json = (body: unknown) => Response.json(body)

// What comes before a change's name in its disclosure key.
const KEY = "20261219100000-"

const RUN = {
  id: RunId.make("cron-2026-12-22T15"),
  trigger: "cron",
  startedAt: new Date("2026-12-22T15:30:00.000Z"),
} as const

// The trades a page of a hot day's object reads here.
const PAGE = 2

export const world = () => {
  const archive = memoryArchiveDb()
  const holdings = memoryHoldingsDb()
  const brokerTotals = memoryBrokerTotalsDb()
  const days = memoryDayBucket()
  const objects = new Map<
    string,
    (url: URL) => Effect.Effect<Response, unknown>
  >()
  const cold = new Set<string>()
  const failing = new Set<string>()
  const asks: Array<string> = []
  const env = Layer.succeed(WorkerEnv)({
    DAYS_BUCKET: days.bucket,
    MARKET_LIVE_INDEX: {
      getByName: () => ({
        fetch: () =>
          Effect.runPromise(
            Effect.gen(function* () {
              const rows = yield* Effect.forEach(objects.keys(), (day) =>
                encodeRecordedDay({
                  day: WibDate.make(day),
                  trades: 1,
                  gap: false,
                  ...(cold.has(day) ? { cold: true } : {}),
                })
              )
              return new Response(`{"days":[${rows.join(",")}]}`)
            })
          ),
      }),
    },
    TRADING_DAY: {
      getByName: (day: string) => ({
        fetch: (url: URL) =>
          Effect.runPromise(
            Effect.suspend(() => {
              asks.push(day)
              return failing.has(day)
                ? Effect.succeed(new Response(null, { status: 500 }))
                : objects.get(day)!(url)
            })
          ),
      }),
    },
  } as unknown as WorkerEnv["Service"])
  const layer = Layer.mergeAll(
    archive.layer,
    holdings.layer,
    brokerTotals.layer,
    recordedDayTrades.pipe(Layer.provide(env))
  )
  // Builds `day` of `trades` in the broker totals, and answers them from its
  // object, a second apart from 09:00 WIB.
  const build = Effect.fnUntraced(function* (
    day: string,
    trades: ReadonlyArray<Trade>,
    builtAt = "2026-11-21T08:00:00.000Z"
  ) {
    const from = Date.parse(`${day}T02:00:00.000Z`)
    objects.set(day, (url) =>
      Effect.sync(() => {
        const codes = new Set(url.searchParams.get("codes")!.split(","))
        const first = Number(url.searchParams.get("after")) + 1
        const page = trades.slice(first, first + PAGE)
        return json({
          trades: page.flatMap(
            (
              [code, buyer, seller, price, lots, board = "RG"],
              index
            ): Array<CodedTradeRow> =>
              codes.has(code)
                ? [
                    [
                      from + (first + index) * 1_000,
                      StockCode.make(code),
                      price,
                      lots,
                      board,
                      BrokerCode.make(buyer),
                      BrokerCode.make(seller),
                    ],
                  ]
                : []
          ),
          last: page.length === 0 ? null : first + page.length - 1,
        })
      })
    )
    yield* writeBuiltDay(
      WibDate.make(day),
      { totals: totalsOf(trades), candles: [], missingTrades: 0 },
      BROKER_TOTALS_VERSION,
      DateTime.makeUnsafe(Date.parse(builtAt))
    ).pipe(Effect.provide(brokerTotals.layer))
  })
  // Stores the ownership change `name` of `code`, a report a holder, as the
  // parse run does, read at `parsedAt`.
  const file = Effect.fnUntraced(function* (
    name: string,
    code: string | null,
    holders: ReadonlyArray<ReadonlyArray<Filed>>,
    parsedAt = "2026-12-20T14:00:00.000Z"
  ) {
    yield* storeChange(
      {
        change: {
          disclosure: DisclosureKey.make(KEY + name),
          day: WibDate.make("2026-12-19"),
          stockCode: code === null ? null : StockCode.make(code),
          file: null,
          revision: 1 as never,
        },
        publishedAt: "2026-12-19T03:00:00.000Z",
        path: "/a.pdf",
        sha256: "s",
        reports: holders.map((filed, index) => ({
          holder: `Holder ${index + 1}`,
          stock_code: code,
          is_director_or_commissioner: null,
          shares_before: null,
          shares_after: null,
          voting_pct_before: null,
          voting_pct_after: null,
          addsUp: true,
          transactions: filed.map(([kind, shares, price_rp, date]) => ({
            kind,
            ownership: null,
            shares,
            price_rp,
            date,
            purpose: null,
          })),
        })),
        costTicks: 0,
      },
      parsedAt
    ).pipe(Effect.provide(holdings.layer))
  })
  const steps = localSteps(layer)
  const results = new Map<string, unknown>()
  // A run; the days whose trades it asked for, each ask of a page.
  const run = Effect.gen(function* () {
    asks.length = 0
    const { daysMatched, daysFailed } = yield* inferredBrokerRun(
      {
        do: (name, effect) =>
          Effect.tap(steps.do(name, effect), (result) =>
            Effect.sync(() => void results.set(name, result))
          ),
      },
      RUN
    )
    return {
      matched: daysMatched,
      failed: daysFailed,
      asked: [...new Set(asks)],
    }
  })
  const rows = (sql: string) =>
    holdings.database
      .prepare(sql)
      .all()
      .map((row) => Object.values(row).join(" "))
  return {
    // What each step returned, by its name.
    results,
    // The record of the last run.
    record: () => storedRun(archive, INFERRED_BROKER_MATCH, RUN.id),
    holdings,
    brokerTotals,
    days,
    objects,
    cold,
    failing,
    asks,
    build,
    file,
    run,
    // Each match as `<change> <holder> <side> <day> <outcome> …`.
    matches: () =>
      rows(
        "SELECT disclosure_key, holder_number, kind, day, outcome, " +
          "coalesce(broker, ''), coalesce(fit, ''), " +
          "coalesce(matched_day, ''), coalesce(broker_lots, '') " +
          "FROM inferred_broker_match " +
          "ORDER BY day, disclosure_key, holder_number, kind"
      ).map((row) => row.slice(KEY.length).trim()),
    // The trades behind `name`'s matches, in order.
    trades: (name: string) =>
      holdings.database
        .prepare(
          "SELECT time, price, lots FROM inferred_broker_trade " +
            "WHERE disclosure_key = ? ORDER BY holder_number, kind, day, number"
        )
        .all(KEY + name)
        .map((row) => Object.values(row)),
  }
}
