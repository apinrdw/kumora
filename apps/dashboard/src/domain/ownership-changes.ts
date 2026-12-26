// The Insider tab's report keys, page keys and filters (spec apinrdw/kumora#1150, tickets
// #1151 and #1152; KSEI moves, apinrdw/kumora#1173), apart from its read
// (server/ownership-changes/stock-page.ts), so the page's search params parse
// them without the server's bindings.
import { BrokerCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { DisclosureKey } from "@/server/disclosures/key"

import { HolderKey } from "./holdings.ts"

// One holder's report in an ownership change, among every change's: the
// change's disclosure and the holder's number in it. The Insider tab's broker
// filter builds the same key in SQL (`keptOf`,
// server/ownership-changes/stock-page.ts), so the two change together.
export const reportKey = (disclosure: DisclosureKey, number: number) =>
  Effect.succeed(`${disclosure} ${number}`)

const Neither = Schema.optional(Schema.Undefined)

const KSEI_MOVE = /^KSEI:(\d{4}-\d{2}-\d{2}):(.*#\d+)$/s

// A KSEI move's place in the tab's list: its KSEI day and its holder's
// identity within the stock (lib/holder-identity.ts), such as
// `KSEI:2026-11-09:DANA LESTARI#1`. It names a place, not a stored line, so a
// link to it still opens there once an ownership change accounts for the move.
//
// Decision: the Insider tab's page key names a place in either source
// (apps/dashboard/docs/adr/0201-the-insider-tabs-page-key-names-a-place-in-either-source.md)
export const KseiMoveKey = Schema.String.check(
  Schema.isPattern(KSEI_MOVE),
  Schema.makeFilter((key) => Schema.is(WibDate)(KSEI_MOVE.exec(key)?.[1]))
).pipe(Schema.brand("KseiMoveKey"))
export type KseiMoveKey = typeof KseiMoveKey.Type

export const kseiMoveKey = (day: WibDate, identity: string) =>
  Effect.succeed(KseiMoveKey.make(`KSEI:${day}:${identity}`))

// The day and the identity of `key`, as KseiMoveKey's checks made sure of.
export const kseiPlaceOf = (key: KseiMoveKey) =>
  Effect.sync(() => {
    const [, day = "", identity = ""] = KSEI_MOVE.exec(key) ?? []
    return { day: WibDate.make(day), identity }
  })

// A place in the tab's list: an ownership change's, by its disclosure, as
// every link shared before the list held KSEI moves names one, or a KSEI
// move's.
//
// Decision: the Insider tab's page key names a place in either source
// (apps/dashboard/docs/adr/0201-the-insider-tabs-page-key-names-a-place-in-either-source.md)
export const PlaceKey = Schema.Union([DisclosureKey, KseiMoveKey])
export type PlaceKey = typeof PlaceKey.Type

// A page of the tab: what is older or newer than the place keyed, or with
// neither the newest page.
export const PageKey = Schema.Union([
  Schema.Struct({ older: PlaceKey, newer: Neither }),
  Schema.Struct({ newer: PlaceKey, older: Neither }),
  Schema.Struct({ older: Neither, newer: Neither }),
])
export type PageKey = typeof PageKey.Type

// The rows the tab keeps: each filter set keeps a row that passes it, and a
// page holds the changes with a row kept and the KSEI moves kept. A filter
// picks rows, never transactions: a change's kept row is summed whole.
export const InsiderFilter = Schema.Struct({
  // Ownership changes only, or KSEI moves only.
  source: Schema.optional(Schema.Literals(["filed", "ksei"])),
  // Directors and commissioners only: an ownership change by the role it
  // states, a KSEI move by the one its holder's newest states.
  role: Schema.optional(Schema.Literal("director-or-commissioner")),
  // A holder with a buy, or a sell, of its own in the change: never a KSEI
  // move, which states neither.
  hasBuy: Schema.optional(Schema.Literal(true)),
  hasSell: Schema.optional(Schema.Literal(true)),
  holder: Schema.optional(HolderKey),
  // One the row lists among its brokers, reported or inferred.
  broker: Schema.optional(BrokerCode),
})
export type InsiderFilter = typeof InsiderFilter.Type

// Every filter off, each named so a search laid over the URL clears it.
export const NO_INSIDER_FILTER = InsiderFilter.make({
  source: undefined,
  role: undefined,
  hasBuy: undefined,
  hasSell: undefined,
  holder: undefined,
  broker: undefined,
})
