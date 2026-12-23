// Held corporate actions checked against IDX's own day summary (issue
// apinrdw/kumora#1118): the first Day close came long after the earliest
// built day of broker totals, so the cum date or ex-date of an action from
// a past year's list mostly predates it, and the parse holds it for want of
// a close. This pass reads IDX's GetStockSummary for each date DayCloseDb
// lacks, the exchange's close and previous close of every code, keeps each
// reply raw in ArchiveDb's idx_day_summary (archive-migrations/0019), and
// runs the parse's own check with it. A date is read from IDX once and
// reused from then on; one IDX has nothing for is asked for again after a
// wait that doubles with each miss (archive-migrations/0022). An admin's
// resolution is never checked again.
// Decision: a corporate action applies only when the exchange's previous
// close agrees (apps/dashboard/docs/adr/0192-a-corporate-action-applies-only-when-the-exchange-s-previous-close-agrees.md)
import {
  type StockCode,
  WibDate,
  isTradingDay,
  wibDateAt,
} from "@workspace/relay"
import { DateTime, Duration, Effect, Option, Schema } from "effect"
import { HttpClient, type HttpClientResponse } from "effect/http"

import { ArchiveDb } from "../archive/archive-db.ts"
import { readCapped } from "../archive/capped-body.ts"
import { decodeRows } from "../d1.ts"
import { dayCloseFigures, verdict, type Figures } from "./parse.ts"
import { eachUnresolved, settle, type Terms } from "./store.ts"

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

// What a summary's body says: how many codes it lists, and the closes of
// the `wanted` ones alone, so no more of it is held than a page asks for.
const readSummary = (body: string, wanted: ReadonlySet<string>) =>
  Effect.sync(() => {
    const closes = new Map<string, DayCloses>()
    let listed = 0
    for (const row of Option.getOrUndefined(decodeSummary(body))?.data ?? []) {
      const read = Option.getOrUndefined(decodeRow(row))
      if (read === undefined) continue
      listed++
      const code = read.StockCode.trim()
      if (wanted.has(code))
        closes.set(code, { previous: read.Previous, close: read.Close })
    }
    return { listed, closes }
  })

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
  return yield* client.get(`${SUMMARY_URL}${day.replaceAll("-", "")}`).pipe(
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

// A date IDX gave nothing to keep for (archive-migrations/0022) waits 2
// days, so the next night's run goes on to dates never asked for, and twice
// as long after each miss in a row, up to 512 days. The dates IDX never has
// so take ever fewer of a run's reads, and can't keep it from the rest.
// ?1 the date, ?2 the run's.
// Decision: a corporate action applies only when the previous close agrees
// (apps/dashboard/docs/adr/0192-a-corporate-action-applies-only-when-the-exchange-s-previous-close-agrees.md)
const MISS = `INSERT INTO idx_day_summary_miss (day, misses, next_read)
VALUES (?1, 1, date(?2, '+2 days'))
ON CONFLICT (day) DO UPDATE SET
  misses = misses + 1,
  next_read = date(?2, '+' || (2 << min(misses, 8)) || ' days')`

const NO_CLOSES: ReadonlyMap<string, DayCloses> = new Map()

// One run's reads of a date's summary, each giving the `wanted` codes'
// closes: from ArchiveDb when kept, else from IDX at most MAX_READS times a
// run, `spacing` apart, and kept when it lists a code. A date IDX gave
// nothing to keep for is a miss, not asked for again until its wait is
// over, in this run or a later one. One summary's body is held at a time.
const makeSummaries = Effect.fnUntraced(function* (spacing: Duration.Input) {
  const today = yield* wibDateAt(yield* DateTime.now)
  let reads = 0
  return Effect.fnUntraced(function* (
    day: WibDate,
    wanted: ReadonlySet<string>
  ) {
    const archive = yield* ArchiveDb
    const [rows = [], waiting = []] = yield* archive.batch([
      {
        sql: "SELECT body FROM idx_day_summary WHERE day = ?",
        params: [day],
      },
      {
        sql: "SELECT 1 FROM idx_day_summary_miss WHERE day = ? AND next_read > ?",
        params: [day, today],
      },
    ])
    const [kept] = yield* decodeRows(Schema.Struct({ body: Schema.String }))(
      rows
    )
    if (kept !== undefined)
      return (yield* readSummary(kept.body, wanted)).closes
    if (waiting.length > 0 || reads >= MAX_READS) return NO_CLOSES
    if (reads > 0) yield* Effect.sleep(spacing)
    reads++
    const body = yield* fetchSummary(day)
    const summary = Option.isSome(body)
      ? yield* readSummary(body.value, wanted)
      : { listed: 0, closes: NO_CLOSES }
    if (Option.isNone(body) || summary.listed === 0) {
      yield* archive.batch([{ sql: MISS, params: [day, today] }])
      return NO_CLOSES
    }
    yield* archive.batch([
      {
        sql: KEEP,
        params: [day, DateTime.formatIso(yield* DateTime.now), body.value],
      },
      { sql: "DELETE FROM idx_day_summary_miss WHERE day = ?", params: [day] },
    ])
    return summary.closes
  })
})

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

// An action the Day close can't settle alone, and the cum date IDX is asked
// for when the Day close has no cum close.
interface Asked {
  readonly action: Terms
  readonly store: Figures
  readonly cumDate: Option.Option<WibDate>
}

// Every held action no admin resolved checked again, a page at a time, the
// closes DayCloseDb lacks read from IDX's summary of the cum date (its
// close) and of the ex-date (its previous close). IDX refusing ends the run;
// what the pages before it settled stands.
export const checkHeldAgainstIdx = Effect.fn("checkHeldAgainstIdx")(
  function* (options: { readonly spacing: Duration.Input }) {
    const archive = yield* ArchiveDb
    const summaries = yield* makeSummaries(options.spacing)
    const checkPage = Effect.fnUntraced(function* (page: ReadonlyArray<Terms>) {
      const fromStore = yield* dayCloseFigures(page)
      const asked: Array<Asked> = []
      // Each date the page needs from IDX, with the codes that need it.
      const wanted = new Map<WibDate, Set<StockCode>>()
      const want = (day: WibDate, code: StockCode) =>
        wanted.set(day, (wanted.get(day) ?? new Set()).add(code))
      for (const [index, action] of page.entries()) {
        const store = fromStore[index]!
        if (store === "waiting") continue
        const cumDate =
          store.cumClose === null
            ? yield* cumDateOf(action.exDate)
            : Option.none<WibDate>()
        if (Option.isSome(cumDate)) want(cumDate.value, action.code)
        if (store.previousClose === null) want(action.exDate, action.code)
        asked.push({ action, store, cumDate })
      }
      const read = new Map<WibDate, ReadonlyMap<string, DayCloses>>()
      for (const day of [...wanted.keys()].sort())
        read.set(day, yield* summaries(day, wanted.get(day)!))
      // A close IDX lists as 0 is none.
      const positive = (close: number | undefined) =>
        close === undefined || close <= 0 ? null : close
      // Decision: a corporate action's row has one write rule
      // (apps/dashboard/docs/adr/0193-a-corporate-action-s-row-has-one-write-rule.md)
      const statements = (yield* Effect.forEach(
        asked,
        Effect.fnUntraced(function* ({ action, store, cumDate }) {
          const figures: Figures = {
            cumClose:
              store.cumClose ??
              positive(
                read.get(Option.getOrUndefined(cumDate)!)?.get(action.code)
                  ?.close
              ),
            previousClose:
              store.previousClose ??
              positive(read.get(action.exDate)?.get(action.code)?.previous),
          }
          return yield* settle(action, yield* verdict(action, figures))
        })
      )).flat()
      if (statements.length > 0) yield* archive.batch(statements)
    })
    yield* eachUnresolved("held", checkPage).pipe(
      Effect.catchTag("IdxRefused", ({ reason }) =>
        Effect.logWarning("IDX refused the corporate-action check", { reason })
      )
    )
  }
)
