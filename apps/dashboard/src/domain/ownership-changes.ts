// The Insider tab's filters (spec apinrdw/kumora#1150, ticket #1152), apart
// from its read (server/ownership-changes/stock-page.ts), so the page's
// search params parse them without the server's bindings.
import { Schema } from "effect"

import { HolderKey } from "./holdings.ts"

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
