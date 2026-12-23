// Held corporate actions checked against IDX's own day summary (issue
// apinrdw/kumora#1118): the Day close store began long after the earliest
// built day of broker totals, so a backfilled action's cum date or ex-date
// mostly predates it, and the parse holds it for want of a close. This pass
// reads IDX's GetStockSummary for each date the store lacks, the exchange's
// close and previous close of every code, keeps each reply raw in ArchiveDb's
// idx_day_summary (archive-migrations/0019), and runs the parse's own check
// with it. A date is read from IDX once and reused from then on. An admin's
// resolution is never checked again.
// Decision: a corporate action applies only when the exchange's previous
// close agrees (apps/dashboard/docs/adr/0192-a-corporate-action-applies-only-when-the-exchange-s-previous-close-agrees.md)
import { StockCode, WibDate, isTradingDay } from "@workspace/relay"
import { DateTime, Duration, Effect, Option, Schema } from "effect"
import { HttpClient, type HttpClientResponse } from "effect/http"

import { ArchiveDb } from "../archive/archive-db.ts"
import { readCapped } from "../archive/capped-body.ts"
import { decodeRows } from "../d1.ts"
import { dayCloseFigures, verdict, type Figures, type Terms } from "./parse.ts"
import { CorporateActionKind } from "./store.ts"

// Decision: the owner accepted IDX terms-of-use exposure for its crons
// (apps/dashboard/docs/adr/0009-the-owner-accepted-idx-s-terms-of-use-exposure.md)
//
// www.idx.id, not www.idx.co.id, whose Cloudflare challenges a Worker.
const SUMMARY_URL =
  "https://www.idx.id/primary/TradingSummary/GetStockSummary?length=9999&start=0&date="

// 945 codes took 630 kB on 2026-11-24.
const MAX_SUMMARY_BYTES = 4_000_000
const SUMMARY_TIMEOUT = Duration.seconds(30)
// A run reads at most this many dates from IDX; the rest wait for the next.
const MAX_READS = 100

// Decision: the owner accepted IDX terms-of-use exposure for its crons
// (apps/dashboard/docs/adr/0009-the-owner-accepted-idx-s-terms-of-use-exposure.md)
//
// 403, Too Many Requests and Cloudflare's challenge end the run: it never
// works round a block.
const REFUSING = new Set([403, 429])
const CHALLENGE = /just a moment|challenge-platform|cf-chl/i

class IdxRefused extends Schema.TaggedError<IdxRefused>()("IdxRefused", {
  reason: Schema.String,
}) {}

// One code's closes in a summary.
interface DayCloses {
  readonly previous: number
  readonly close: number
}

const SummaryRow = Schema.Struct({
  StockCode: Schema.String,
  Previous: Schema.Finite,
  Close: Schema.Finite,
})
const decodeRow = Schema.decodeUnknownOption(SummaryRow)
const decodeSummary = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ data: Schema.Array(Schema.Unknown) }))
)

// Every code's closes a summary lists; none for a body that lists no code.
const summaryOf = (body: string) =>
  Option.flatMap(decodeSummary(body), ({ data }) => {
    const closes = new Map<string, DayCloses>()
    for (const row of data)
      Option.map(decodeRow(row), (read) =>
        closes.set(read.StockCode.trim(), {
          previous: read.Previous,
          close: read.Close,
        })
      )
    return closes.size === 0 ? Option.none() : Option.some(closes)
  })

const compact = (day: WibDate) => day.replaceAll("-", "")

// IDX's answer for `day`: its body, none when it isn't one to keep.
const readAnswer = Effect.fnUntraced(function* (
  day: WibDate,
  response: HttpClientResponse.HttpClientResponse
) {
  const { status } = response
  if (REFUSING.has(status))
    return yield* new IdxRefused({ reason: `IDX answered ${status}` })
  if (response.headers["cf-mitigated"] !== undefined)
    return yield* new IdxRefused({ reason: "Cloudflare answered a challenge" })
  const text = new TextDecoder().decode(
    yield* readCapped(response, MAX_SUMMARY_BYTES, "IDX's day summary")
  )
  if (
    text.trimStart().startsWith("<") &&
    (status === 200 || CHALLENGE.test(text))
  )
    return yield* new IdxRefused({ reason: "Cloudflare answered a challenge" })
  if (status !== 200) {
    yield* Effect.logWarning(`IDX's day summary of ${day} answered ${status}`)
    return Option.none<string>()
  }
  return Option.some(text)
})

const fetchSummary = Effect.fnUntraced(function* (day: WibDate) {
  const client = yield* HttpClient.HttpClient
  return yield* client.get(`${SUMMARY_URL}${compact(day)}`).pipe(
    Effect.flatMap((response) => readAnswer(day, response)),
    Effect.timeoutOrElse({
      duration: SUMMARY_TIMEOUT,
      orElse: () => Effect.succeed(Option.none<string>()),
    }),
    Effect.catchTags({
      HttpClientError: () => Effect.succeed(Option.none<string>()),
      NonRetryable: ({ message }) =>
        Effect.as(Effect.logWarning(message), Option.none<string>()),
    })
  )
})

const KEEP =
  "INSERT OR IGNORE INTO idx_day_summary (day, received_at, body) VALUES (?, ?, ?)"

// Each date's summary for one run: from ArchiveDb when kept, else from IDX
// at most MAX_READS times, `spacing` apart, and kept when it lists a code.
const makeSummaries = (spacing: Duration.Input) => {
  const read = new Map<WibDate, Option.Option<Map<string, DayCloses>>>()
  let reads = 0
  return Effect.fnUntraced(function* (day: WibDate) {
    const known = read.get(day)
    if (known !== undefined) return known
    const archive = yield* ArchiveDb
    const [rows = []] = yield* archive.batch([
      { sql: "SELECT body FROM idx_day_summary WHERE day = ?", params: [day] },
    ])
    const [kept] = yield* decodeRows(Schema.Struct({ body: Schema.String }))(
      rows
    )
    if (kept !== undefined) {
      const summary = summaryOf(kept.body)
      read.set(day, summary)
      return summary
    }
    if (reads >= MAX_READS) return Option.none()
    if (reads > 0) yield* Effect.sleep(spacing)
    reads++
    const body = yield* fetchSummary(day)
    const summary = Option.flatMap(body, summaryOf)
    if (Option.isSome(body) && Option.isSome(summary))
      yield* archive.batch([
        {
          sql: KEEP,
          params: [day, DateTime.formatIso(yield* DateTime.now), body.value],
        },
      ])
    read.set(day, summary)
    return summary
  })
}

// The trading day before `day`, none outside the schedule's years.
const cumDateOf = (day: WibDate) =>
  Effect.gen(function* () {
    let at = DateTime.makeUnsafe(day)
    for (;;) {
      at = DateTime.subtract(at, { days: 1 })
      const candidate = WibDate.make(DateTime.formatIso(at).slice(0, 10))
      if (yield* isTradingDay(candidate)) return Option.some(candidate)
    }
  }).pipe(
    Effect.catchTag("ScheduleYearMissing", () =>
      Effect.succeed(Option.none<WibDate>())
    )
  )

const HeldRow = Schema.Struct({
  code: StockCode,
  kind: CorporateActionKind,
  exDate: WibDate,
  oldShares: Schema.Number,
  newShares: Schema.Number,
  exercisePrice: Schema.NullOr(Schema.Number),
})

const APPLY = `UPDATE corporate_action
SET status = 'applied', factor = ?, factor_basis = 'terms'
WHERE code = ? AND kind = ? AND ex_date = ? AND status = 'held'
  AND resolved_by IS NULL`

// Every unresolved held action checked again, the closes the Day close store
// lacks read from IDX's summary of the cum date (its close) and of the
// ex-date (its previous close). IDX refusing ends the run; what it settled
// by then stands.
export const checkHeldAgainstIdx = Effect.fn("checkHeldAgainstIdx")(
  function* (options: { readonly spacing: Duration.Input }) {
    const archive = yield* ArchiveDb
    const [rows = []] = yield* archive.batch([
      {
        sql: "SELECT code, kind, ex_date AS exDate, old_shares AS oldShares, new_shares AS newShares, exercise_price AS exercisePrice FROM corporate_action WHERE status = 'held' AND resolved_by IS NULL ORDER BY ex_date",
        params: [],
      },
    ])
    const held: ReadonlyArray<Terms> = yield* decodeRows(HeldRow)(rows)
    const fromStore = yield* dayCloseFigures(held)
    const summaries = makeSummaries(options.spacing)
    const closeOn = Effect.fnUntraced(function* (
      day: Option.Option<WibDate>,
      code: StockCode,
      pick: (closes: DayCloses) => number
    ) {
      if (Option.isNone(day)) return null
      const summary = yield* summaries(day.value)
      const closes = Option.getOrUndefined(summary)?.get(code)
      return closes === undefined || pick(closes) <= 0 ? null : pick(closes)
    })
    const settle = Effect.fnUntraced(function* (action: Terms, store: Figures) {
      const figures: Figures = {
        cumClose:
          store.cumClose ??
          (yield* closeOn(
            yield* cumDateOf(action.exDate),
            action.code,
            ({ close }) => close
          )),
        previousClose:
          store.previousClose ??
          (yield* closeOn(
            Option.some(action.exDate),
            action.code,
            ({ previous }) => previous
          )),
      }
      const outcome = yield* verdict(action, figures)
      if (outcome.status !== "applied") return
      yield* archive.batch([
        {
          sql: APPLY,
          params: [outcome.factor, action.code, action.kind, action.exDate],
        },
      ])
    })
    yield* Effect.forEach(
      held,
      (action, index) => {
        const store = fromStore[index]!
        return store === "waiting" ? Effect.void : settle(action, store)
      },
      { discard: true }
    ).pipe(
      Effect.catchTag("IdxRefused", ({ reason }) =>
        Effect.logWarning("IDX refused the corporate-action check", { reason })
      )
    )
  }
)
