// Which KSEI moves a stock's trades account for (spec apinrdw/kumora#1171,
// "Matching"), against every way of giving them out. What the tab shows of it
// is in tests/server/ownership-changes/ksei-moves.test.ts.
import { assert, describe, it } from "@effect/vitest"
import { WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { HolderKey } from "@/domain/holdings"
import { accountedMoves } from "@/domain/ksei-moves"

const HOLDER = HolderKey.make("BUDI SANTOSO")

// Monday 2 to Friday 13 November 2026.
const DAYS = [2, 3, 4, 5, 6, 9, 10, 11, 12, 13].map((day) =>
  WibDate.make(`2026-11-${String(day).padStart(2, "0")}`)
)

// `count` moves or trades of a few sizes, a day and size each, from `seed`.
const random = (seed: number) => {
  let state = seed
  const next = (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff
    return (state >> 8) % below
  }
  return (count: number) =>
    Array.from({ length: next(count) + 1 }, () => ({
      at: next(DAYS.length),
      size: next(3) + 1,
    }))
}

// The most of `trades` that can each have a move of their size and own, 0 to
// 3 trading days after, tried every way.
const mostMatched = (
  trades: ReadonlyArray<{ at: number; size: number }>,
  moves: ReadonlyArray<{ at: number; size: number }>
): number => {
  const [trade, ...rest] = trades
  if (trade === undefined) return 0
  const without = mostMatched(rest, moves)
  return moves.reduce((most, move, index) => {
    const lag = move.at - trade.at
    if (most > without || move.size !== trade.size || lag < 0 || lag > 3)
      return most
    const left = moves.filter((_, each) => each !== index)
    return Math.max(most, 1 + mostMatched(rest, left))
  }, without)
}

describe("trades of the same sizes on days near one another", () => {
  it.effect(
    "have as many moves as any way of giving them out, each trade one that agrees where there is one",
    () =>
      Effect.gen(function* () {
        for (let seed = 1; seed <= 2_000; seed += 1) {
          const draw = random(seed)
          const moves = draw(6).map(({ at, size }) => ({
            day: DAYS[at] ?? WibDate.make("2026-11-02"),
            holderKey: HOLDER,
            move: "up" as const,
            change: size * 100,
            stakeBefore: 600,
            stakeNow: 610,
            heldAbout: 10_000_000,
            at,
            size,
          }))
          // One trade a day and size: a second statement of it is the same.
          const trades = [
            ...new Map(
              draw(6).map((trade) => [`${trade.at} ${trade.size}`, trade])
            ).values(),
          ]
          const { byReport } = yield* accountedMoves(
            moves,
            trades.map(({ at, size }) => ({
              at,
              size,
              holderKey: HOLDER,
              sharesBefore: null,
              sharesAfter: null,
              transactions: [
                {
                  kind: "buy" as const,
                  shares: size * 100,
                  date: DAYS[at] ?? null,
                },
              ],
            })),
            new Map()
          )
          const had = [...byReport].flatMap(([trade, own]) =>
            [...own.moves].map((move) => ({ trade, move }))
          )
          const said = `seed ${seed}`
          for (const { trade, move } of had) {
            assert.strictEqual(move.size, trade.size, said)
            assert.isTrue(move.at >= trade.at && move.at <= trade.at + 3, said)
          }
          assert.strictEqual(
            new Set(had.map(({ move }) => move)).size,
            mostMatched(trades, moves),
            said
          )
          assert.strictEqual(
            had.length,
            trades.filter((trade) => mostMatched([trade], moves) === 1).length,
            said
          )
        }
      }),
    { timeout: 20_000 }
  )
})

// A holder's trades around 5% (1,000 shares here), all filed as they were, and
// KSEI's moves of the holdings two trading days after each.
const history = (seed: number) => {
  const draw = random(seed)
  const line = 1_000
  const start = 700 + (draw(1)[0]?.size ?? 1) * 200 + (seed % 97)
  let held = start
  let listed = start
  const reports = []
  const moves = []
  for (const [at, day] of DAYS.slice(0, -2).entries()) {
    const settled = DAYS[at + 2]
    const [{ at: odd, size } = { at: 0, size: 1 }] = draw(1)
    if (odd > 5 || settled === undefined) continue
    // Sizes no two trades share, so each move is told by its own.
    const net = (odd % 2 === 0 ? 1 : -1) * (size * 100 + at * 11 + odd)
    const before = held
    held += net
    reports.push({
      holderKey: HOLDER,
      sharesBefore: before,
      sharesAfter: held,
      transactions: [
        {
          kind: net > 0 ? ("buy" as const) : ("sell" as const),
          shares: Math.abs(net),
          date: day,
        },
      ],
    })
    const was = listed >= line
    const is = held >= line
    if (was || is)
      moves.push({
        day: settled,
        holderKey: HOLDER,
        move: was
          ? is
            ? net > 0
              ? ("up" as const)
              : ("down" as const)
            : ("off list" as const)
          : ("new" as const),
        change: was ? (is ? net : -listed) : held,
        stakeBefore: was ? 500 : null,
        stakeNow: is ? 501 : null,
        heldAbout: is ? held : null,
      })
    listed = held
  }
  return { reports, moves }
}

type Reports = ReturnType<typeof history>["reports"]

// `reports` three to one, each from the shares its first starts from to those
// its last ends at.
const inThrees = (reports: Reports): Reports => {
  const joined: Reports = []
  for (let at = 0; at < reports.length; at += 3) {
    const three = reports.slice(at, at + 3)
    joined.push({
      holderKey: HOLDER,
      sharesBefore: three[0]?.sharesBefore ?? 0,
      sharesAfter: three.at(-1)?.sharesAfter ?? 0,
      transactions: three.flatMap(({ transactions }) => transactions),
    })
  }
  return joined
}

describe("a holder that files every trade", () => {
  it.effect(
    "has every Up and Down accounted for, and with one trade a report every New and Off list too",
    () =>
      Effect.gen(function* () {
        const seen = new Set<string>()
        for (let seed = 1; seed <= 2_000; seed += 1) {
          const { reports, moves } = history(seed)
          const { filed } = yield* accountedMoves(
            moves,
            // Three trades to a report, as one filing can hold.
            seed % 2 === 0 ? reports : inThrees(reports),
            new Map()
          )
          for (const move of moves) seen.add(move.move)
          assert.deepStrictEqual(
            moves.filter(
              (move) =>
                (move.move === "up" || move.move === "down") && !filed.has(move)
            ),
            [],
            `seed ${seed}`
          )
          if (seed % 2 === 0)
            assert.deepStrictEqual(
              moves.filter((move) => !filed.has(move)),
              [],
              `seed ${seed}`
            )
        }
        assert.strictEqual(seen.size, 4)
      }),
    { timeout: 20_000 }
  )
})
