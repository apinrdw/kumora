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
