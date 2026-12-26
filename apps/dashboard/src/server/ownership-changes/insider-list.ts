// The Insider tab's list, one of two sources (apinrdw/kumora#1173): ownership
// changes at their published day and KSEI moves at their KSEI day, newest
// first. Within a day the changes come first, by publish time and then
// disclosure key, the latest first, and the moves after them by their
// holder's identity. A page is cut from both here; stock-page.ts reads the
// changes and their holders.
//
// Decision: the Insider tab's page key names a place in either source
// (apps/dashboard/docs/adr/0201-the-insider-tabs-page-key-names-a-place-in-either-source.md)
import type { WibDate } from "@workspace/relay"
import { Effect, Order, Schema } from "effect"

import {
  kseiMoveKey,
  KseiMoveKey,
  kseiPlaceOf,
  type PageKey,
  type PlaceKey,
} from "@/domain/ownership-changes"

import type { DisclosureKey } from "../disclosures/key.ts"

type Place =
  | { readonly source: "filed"; readonly disclosure: DisclosureKey }
  | {
      readonly source: "ksei"
      readonly day: WibDate
      readonly identity: string
    }

const isKseiMoveKey = Schema.is(KseiMoveKey)

// The place `page` is keyed on; undefined for the newest page.
export const placeOf = Effect.fnUntraced(function* (
  page: PageKey | undefined
): Effect.fn.Return<Place | undefined> {
  const key = page?.older ?? page?.newer
  if (key === undefined) return undefined
  return isKseiMoveKey(key)
    ? { source: "ksei", ...(yield* kseiPlaceOf(key)) }
    : { source: "filed", disclosure: key }
})

interface FiledChange {
  readonly day: WibDate
  readonly disclosure: DisclosureKey
}
interface Move {
  readonly day: WibDate
  readonly identity: string
}

// A change or a move of the list, and the key of its place.
export type Entry<C, M> = { readonly day: WibDate; readonly key: PlaceKey } & (
  | { readonly change: C; readonly move?: undefined }
  | { readonly move: M; readonly change?: undefined }
)

// The moves' order in the list: the newest day first, then by identity.
const LIST_ORDER = Order.combine<Move>(
  Order.flip(Order.mapInput(Order.String, ({ day }) => day)),
  Order.mapInput(Order.String, ({ identity }) => identity)
)
const OLDEST_FIRST = Order.flip(LIST_ORDER)

// Whether a move is past the place in the direction read. A change's place is
// on `keyedDay`, undefined when no stock has such a change, and before every
// move of that day.
const past = (
  place: Place | undefined,
  keyedDay: WibDate | undefined,
  older: boolean
) =>
  Effect.succeed((move: Move) => {
    if (place === undefined) return true
    if (place.source === "ksei") {
      const order = LIST_ORDER(move, place)
      return older ? order > 0 : order < 0
    }
    if (keyedDay === undefined) return false
    return older ? move.day <= keyedDay : move.day > keyedDay
  })

// The page's entries, newest first, at most `size`, and whether a further one
// was there. `changes` are those read from the page's place on, nearest it
// first, with one past `size` where there is one; `moves` are the stock's
// that the filters keep, in any order.
export const listPage = Effect.fnUntraced(function* <
  C extends FiledChange,
  M extends Move,
>(
  page: PageKey | undefined,
  keyedDay: WibDate | undefined,
  changes: ReadonlyArray<C>,
  moves: ReadonlyArray<M>,
  size: number
) {
  const toward = page?.newer === undefined ? "older" : "newer"
  const older = toward === "older"
  const isPast = yield* past(yield* placeOf(page), keyedDay, older)
  const near = moves
    .filter(isPast)
    .sort(older ? LIST_ORDER : OLDEST_FIRST)
    .slice(0, size + 1)
  const filed = changes.map((change): Entry<C, M> => ({
    day: change.day,
    key: change.disclosure,
    change,
  }))
  const ksei: Array<Entry<C, M>> = []
  for (const move of near)
    ksei.push({
      day: move.day,
      key: yield* kseiMoveKey(move.day, move.identity),
      move,
    })
  // The sort is stable, so each source keeps its own order within a day.
  const both = older
    ? [...filed, ...ksei].sort((a, b) => b.day.localeCompare(a.day))
    : [...ksei, ...filed].sort((a, b) => a.day.localeCompare(b.day))
  const kept = both.slice(0, size)
  return {
    toward,
    entries: older ? kept : kept.reverse(),
    more: both.length > size,
  } as const
})
