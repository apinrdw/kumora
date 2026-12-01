// What every archive's status has in common: the shareholding archive's
// (../shareholding/archive-status.ts) and the KSEI archive's
// (../ksei/archive-status.ts).

export type ArchiveState =
  | "nothing-archived"
  | "needs-attention"
  | "waiting"
  | "current"

/** When the schedule next parses, an ISO instant. Null on a stage that runs
 * no schedule. */
export type ParseSchedule = { readonly nextParseRun: string } | null
