// What the archives' statuses have in common: the shareholding archive's
// (../shareholding/archive-status.ts), the KSEI archive's
// (../ksei/archive-status.ts) and the disclosure archive's
// (../disclosures/disclosure-status.ts).

export type ArchiveState =
  | "nothing-archived"
  | "needs-attention"
  | "waiting"
  | "current"

/** When the schedule next parses, an ISO instant. Null on a stage that runs
 * no schedule. */
export type ParseSchedule = { readonly nextParseRun: string } | null
