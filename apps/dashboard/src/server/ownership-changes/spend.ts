// What Workers AI's answers cost, in ArchiveDb's ai_spend
// (archive-migrations/0027_ai_spend.sql, its run from 0028, found by it from
// 0029, a refusal marked from 0030): one row an answer, counted across runs
// by WIB day against the daily cap, and by run for a run's cost and its
// reads'. The forms' rules cost nothing.
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
import { wibDateAt } from "@workspace/relay"
import { DateTime, Effect, Schema } from "effect"

import { TICKS_PER_NEURON } from "../../lib/disclosure-run-log.ts"
import { ArchiveDb } from "../archive/archive-db.ts"
import type { PageRead } from "../archive/page-read.ts"
import type { RunId } from "../archive/run.ts"
import { decodeRows } from "../d1.ts"
import type { DisclosureKey } from "../disclosures/key.ts"
import { OWNERSHIP_PARSER_VERSION } from "./version.ts"

// The owner's cap on a WIB day's Workers AI spend, 10,000 neurons, Workers
// AI's free daily allowance (apinrdw/kumora#1149), in ticks: $0.11. A day
// past it asks Workers AI nothing more until the next.
export const DAILY_SPEND_CAP_TICKS = 10_000 * TICKS_PER_NEURON

// A read step's identity: the run, and the disclosure it reads, once a run.
export interface ReadStep {
  readonly run: RunId
  readonly disclosure: DisclosureKey
}

// Records what a Workers AI answer for the attachment `path` of the read
// `step` cost, as it comes: a read that then fails spent it too, and so did
// an answer that refuses, marked so it never reads as Workers AI answering.
export const recordSpend = Effect.fnUntraced(function* (
  step: ReadStep,
  path: string,
  {
    costTicks,
    refusal,
  }: { readonly costTicks: number; readonly refusal: string | null }
) {
  const now = yield* DateTime.now
  yield* (yield* ArchiveDb).batch([
    {
      sql:
        "INSERT INTO ai_spend (day, spent_at, disclosure_key, path, " +
        "parser_version, cost_ticks, run_id, refused) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      params: [
        yield* wibDateAt(now),
        DateTime.formatIso(now),
        step.disclosure,
        path,
        OWNERSHIP_PARSER_VERSION,
        Math.round(costTicks),
        step.run,
        refusal === null ? 0 : 1,
      ],
    },
  ])
})

const Spent = Schema.Struct({ ticks: Schema.Number })

const SPENT_ON =
  "SELECT COALESCE(SUM(cost_ticks), 0) AS ticks FROM ai_spend WHERE day = ?"

const spentOf = Effect.fnUntraced(function* (
  rows: ReadonlyArray<Record<string, unknown>>
) {
  return (yield* decodeRows(Spent)(rows))[0]?.ticks ?? 0
})

// What Workers AI's answers cost on the WIB day of now, in ticks, but for
// the read `step`'s own: a retried step finds its earlier attempts' spend,
// and must decide as its first attempt did (CODING_STANDARDS.md,
// "Cloudflare Workflow steps"). A step so goes past the cap by at most its
// own files; its spend counts for every other step, and for the same
// disclosure in another run.
export const spentTodayBesides = Effect.fnUntraced(function* (step: ReadStep) {
  const [rows = []] = yield* (yield* ArchiveDb).batch([
    {
      sql: `${SPENT_ON} AND NOT (run_id IS ? AND disclosure_key = ?)`,
      params: [
        yield* wibDateAt(yield* DateTime.now),
        step.run,
        step.disclosure,
      ],
    },
  ])
  return yield* spentOf(rows)
})

const SPENT_BY = "SELECT COALESCE(SUM(cost_ticks), 0) AS ticks FROM ai_spend"

// What the run `run`'s Workers AI answers cost, in ticks: every answer it
// bought, its retried read steps' and those of the changes it left waiting
// included.
export const spentInRun = Effect.fnUntraced(function* (run: RunId) {
  const [rows = []] = yield* (yield* ArchiveDb).batch([
    { sql: `${SPENT_BY} WHERE run_id = ?`, params: [run] },
  ])
  return yield* spentOf(rows)
})

// What the read `step`'s Workers AI answers cost, in ticks, its earlier
// attempts' included. A run's cost is its reads' and those of the changes it
// left waiting or over the cap, which their later read in another run
// doesn't count.
export const spentBy = Effect.fnUntraced(function* (step: ReadStep) {
  const [rows = []] = yield* (yield* ArchiveDb).batch([
    {
      sql: `${SPENT_BY} WHERE run_id = ? AND disclosure_key = ?`,
      params: [step.run, step.disclosure],
    },
  ])
  return yield* spentOf(rows)
})

const Answered = Schema.Struct({ answeredAt: Schema.NullOr(Schema.String) })

/** The day's spend against the cap, and when Workers AI last answered. */
interface WorkersAiSpend {
  // In ticks, on the WIB day of the page's now.
  readonly spentToday: number
  readonly capTicks: number
  // An ISO instant, null when Workers AI never answered. An answer that
  // refused isn't one: the refusal alarm runs from the last real answer.
  readonly answeredAt: string | null
}

// The spend as a part of the disclosures page's read, on the WIB day of
// `now`. The last answer is found through the day index: the newest day's
// rows that didn't refuse, then their newest.
export const workersAiSpendRead = Effect.fnUntraced(function* (
  now: DateTime.Utc
) {
  return {
    kinds: [],
    statements: [
      { sql: SPENT_ON, params: [yield* wibDateAt(now)] },
      {
        sql:
          "SELECT MAX(spent_at) AS answeredAt FROM ai_spend WHERE NOT " +
          "refused AND day = (SELECT MAX(day) FROM ai_spend WHERE NOT refused)",
        params: [],
      },
    ],
    read: ([spent = [], answered = []]) =>
      Effect.gen(function* () {
        return {
          spentToday: yield* spentOf(spent),
          capTicks: DAILY_SPEND_CAP_TICKS,
          answeredAt:
            (yield* decodeRows(Answered)(answered))[0]?.answeredAt ?? null,
        }
      }),
  } satisfies PageRead<WorkersAiSpend>
})
