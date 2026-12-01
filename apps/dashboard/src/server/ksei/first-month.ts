// The KSEI archive's first month. Free of server imports, so the page's
// components can name it.
import { Effect } from "effect"

// The archive's first month, as YYYY-MM: the first the coverage shows
// (coverage.ts), the first a Deep backfill probes (deep.ts), and the first
// whose reports a run stores (archive-run.ts, deep.ts).
// Decision: the KSEI archive keeps November 2018 on, probed up to KSEI's lists
// (apps/dashboard/docs/adr/0049-the-ksei-archive-starts-at-november-2018.md)
export const FIRST_MONTH = "2018-11"

export const FIRST_YEAR = Number(FIRST_MONTH.slice(0, 4))

// Whether `period`, a period end (YYYY-MM-DD) or a month (YYYY-MM), is in
// the archive: from FIRST_MONTH on. Both compare as text.
export const inArchive = Effect.fnUntraced(function* (period: string) {
  return period >= FIRST_MONTH
})
