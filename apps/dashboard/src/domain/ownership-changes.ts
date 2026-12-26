// The Insider tab's report keys, page keys and filters (spec apinrdw/kumora#1150, tickets
// #1151 and #1152), apart from its read (server/ownership-changes/
// stock-page.ts), so the page's search params parse them without the
// server's bindings.
import { Effect, Schema } from "effect"

import { DisclosureKey } from "@/server/disclosures/key"

import { HolderKey } from "./holdings.ts"

// One holder's report in an ownership change, among every change's: the
// change's disclosure and the holder's number in it.
export const reportKey = (disclosure: DisclosureKey, number: number) =>
  Effect.succeed(`${disclosure} ${number}`)

const Neither = Schema.optional(Schema.Undefined)

// A page of the tab: the changes older or newer than the one keyed, or with
// neither the newest page.
export const PageKey = Schema.Union([
  Schema.Struct({ older: DisclosureKey, newer: Neither }),
  Schema.Struct({ newer: DisclosureKey, older: Neither }),
  Schema.Struct({ older: Neither, newer: Neither }),
])
export type PageKey = typeof PageKey.Type

// The rows the tab keeps: each filter set keeps a row that passes it, and a
// page holds the changes with a row kept. A filter picks rows, never
// transactions: a kept row is summed whole.
export const InsiderFilter = Schema.Struct({
  // Directors and commissioners only.
  role: Schema.optional(Schema.Literal("director-or-commissioner")),
  // A holder with a buy, or a sell, of its own in the change.
  hasBuy: Schema.optional(Schema.Literal(true)),
  hasSell: Schema.optional(Schema.Literal(true)),
  holder: Schema.optional(HolderKey),
})
export type InsiderFilter = typeof InsiderFilter.Type

// Every filter off, each named so a search laid over the URL clears it.
export const NO_INSIDER_FILTER = InsiderFilter.make({
  role: undefined,
  hasBuy: undefined,
  hasSell: undefined,
  holder: undefined,
})
