// The IDX decree each trading rule in the code follows: II-A (session times in
// schedule.ts, ticks and price limits in ticks.ts) and II-X (the Special
// Monitoring Board's limits, ticks.ts). A daily workflow fails once IDX lists a
// newer one (.github/workflows/idx-rule-list.yml). Then read the new decree,
// change those two files where it differs, and only then its number here.
export const RULE_DECREES = {
  "II-A": "Kep-00186/BEI/12-2026",
  "II-X": "Kep-00140/BEI/09-2026",
} as const
