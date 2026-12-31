// The KSEI report kinds and how the admin page names them. Free of server
// imports, so the page's components and the e2e seed can use it.
import { WibDate } from "@workspace/relay"
import { Schema } from "effect"

export const KseiReportKind = Schema.Literals([
  "securities-statistics",
  "securities-holdings",
])
export type KseiReportKind = typeof KseiReportKind.Type

// Names one parsed Securities holdings report, by its period end.
export const ParsedKseiReportKey = Schema.Struct({ date: WibDate })
export type ParsedKseiReportKey = typeof ParsedKseiReportKey.Type

export const KIND_LABEL: Record<KseiReportKind, string> = {
  "securities-statistics": "Securities statistics",
  "securities-holdings": "Securities holdings",
}
