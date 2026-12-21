import { SHARES_PER_LOT, type BookFigures } from "@workspace/relay"
import { Effect } from "effect"

// What a book shows from a code's book figures (packages/relay
// book-figures.ts), each undefined without them:
// - vwap: the day's regular-board value over its volume in shares, the
//   footprint chart's VWAP line at its latest minute.
// - netFlow: buy-aggressor value less sell-aggressor value, in rupiah.
// - buyShare: the buy-aggressor value's percent of all aggressor value;
//   undefined too before the first trade with a side.
// - rvol: Relative volume, the day's volume over its baseline's up to this
//   minute; undefined too without a baseline, or one with no lots yet.
export const readBookFigures = (figures: BookFigures | undefined) =>
  Effect.sync(() => {
    if (figures === undefined)
      return {
        vwap: undefined,
        netFlow: undefined,
        buyShare: undefined,
        rvol: undefined,
      }
    const aggressor = figures.buyValue + figures.sellValue
    const baseline = figures.baselineVolume ?? 0
    return {
      vwap:
        figures.volume === 0
          ? undefined
          : figures.value / (figures.volume * SHARES_PER_LOT),
      netFlow: figures.buyValue - figures.sellValue,
      buyShare:
        aggressor === 0 ? undefined : (figures.buyValue / aggressor) * 100,
      rvol: baseline > 0 ? figures.volume / baseline : undefined,
    }
  })

// Relative volume turns amber from 2x, wherever it shows.
export const RVOL_WARN = 2

// The real ratio to a tenth: 5.2x.
export const rvolText = (rvol: number) =>
  Effect.sync(() => `${rvol.toFixed(1)}x`)
