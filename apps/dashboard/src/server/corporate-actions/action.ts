// A corporate action's kind, status and factor basis (spec
// apinrdw/kumora#1113), free of server imports so the admin page's
// components read the same definitions the store writes.
import { Schema } from "effect"

export const CorporateActionKind = Schema.Literals([
  "split",
  "reverse_split",
  "rights_issue",
  // New shares on top of the old for nothing, a stock dividend's too.
  "bonus",
])

// Applied: it adjusts. Held: it disagrees with the exchange's previous
// close, or a close is missing. Waiting: its ex-date isn't sealed yet.
// Dismissed: an admin's alone.
export const CorporateActionStatus = Schema.Literals([
  "applied",
  "held",
  "waiting",
  "dismissed",
])
export type CorporateActionStatus = typeof CorporateActionStatus.Type

// Where an applied action's factor comes from: Stockbit's terms, or the
// exchange's previous close on the ex-date over the cum close.
export const FactorBasis = Schema.Literals(["terms", "close"])
export type FactorBasis = typeof FactorBasis.Type

// What the Corporate actions page lists: every status, or one.
export const CorporateActionFilter = Schema.Literals([
  "all",
  ...CorporateActionStatus.literals,
])
export type CorporateActionFilter = typeof CorporateActionFilter.Type
