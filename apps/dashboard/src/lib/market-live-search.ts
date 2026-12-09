// The selected stock code, the recorded day and the book event a link lands
// on, as Market Live Waves read them from its URL (spec apinrdw/kumora#138,
// "Route and nav"). Market Ocean reads them the same way, and /market-live's
// redirect carries them there.
import { StockCode } from "@workspace/client"
import { WibDate } from "@workspace/relay"
import { Effect, Option, Schema } from "effect"

// A book or order flow event's key (lib/book-events.ts eventKey).
const EventKey = Schema.NonEmptyString

export interface MarketLiveSearch {
  readonly code?: StockCode | undefined
  // The recorded day shown; none for the live page.
  readonly day?: WibDate | undefined
  // The book event the readout's list picks and scrolls to once it lands.
  readonly event?: string | undefined
}

// Selected when the URL names none, or one that doesn't parse.
export const DEFAULT_CODE = StockCode.make("BBCA")

/**
 * Keeps the fields that parse and drops anything else, so a stale link
 * still opens the page. A dropped one is set `undefined`: the router lays the
 * validated search over the raw one, which would keep it.
 */
export const parseMarketLiveSearch = (
  raw: Record<string, unknown>
): Effect.Effect<MarketLiveSearch> =>
  Effect.sync(() => {
    const code = Schema.decodeUnknownOption(StockCode)(raw.code)
    const day = Schema.decodeUnknownOption(WibDate)(raw.day)
    const event = Schema.decodeUnknownOption(EventKey)(raw.event)
    return {
      code: Option.getOrUndefined(code),
      day: Option.getOrUndefined(day),
      event: Option.getOrUndefined(event),
    }
  })
