// Issue apinrdw/kumora#1118: a corporate action whose cum date or ex-date
// predates the first Day close is checked against IDX's own day summary for
// those dates, each summary read once, kept raw and reused. The summaries
// here are IDX's recorded replies for those dates, cut to four codes (AADI,
// ABBA, BAJA, BMAS).
import { assert, describe, it } from "@effect/vitest"
import { IngestProtocolVersion } from "@workspace/relay"
import { DateTime, Effect, Layer } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"

import { ArchiveDb } from "@/server/archive/archive-db"
import { checkHeldAgainstIdx } from "@/server/corporate-actions/idx-check"
import { parseReply } from "@/server/corporate-actions/parse"
import { keepReply } from "@/server/corporate-actions/replies"
import { CHECK_PAGE } from "@/server/corporate-actions/store"

import { memoryArchiveDb } from "../archive/memory-archive-db"
import { memoryDayCloseDb } from "../day-close/memory-day-close-db"
import summary20260925 from "./fixtures/idx-stock-summary-20260925.json"
import summary20260928 from "./fixtures/idx-stock-summary-20260928.json"
import summary20261123 from "./fixtures/idx-stock-summary-20261123.json"
import summary20261124 from "./fixtures/idx-stock-summary-20261124.json"
import rightissue from "./fixtures/stockbit-rightissue.json"

const SUMMARY_URL =
  "https://www.idx.id/primary/TradingSummary/GetStockSummary?length=9999&start=0&date="

const RECORDED: Record<string, unknown> = {
  "20260925": summary20260925,
  "20260928": summary20260928,
  "20261123": summary20261123,
  "20261124": summary20261124,
}

// Stockbit's rights issues as #1119 recorded them: BMAS 655:104 at 350, ex
// 2026-11-24 (cum 2026-11-23, close 428; IDX's previous close 418 for a TERP
// of 417.31), and BAJA 2:1 at 500, ex 2026-09-28 (cum 2026-09-25, close
// 334, out of the money; IDX's previous close 334).
const rows = rightissue.data.rightissue.filter(({ company_symbol }) =>
  ["BMAS", "BAJA"].includes(company_symbol)
)
const BMAS_TERP = (428 * 655 + 350 * 104) / 759

interface Stored {
  readonly code: string
  readonly exDate: string
  readonly status: string
  readonly factor: number | null
}

const setup = (
  options: { readonly answer?: (day: string) => Response } = {}
) => {
  const archive = memoryArchiveDb()
  const closes = memoryDayCloseDb()
  const idx = {
    requests: new Array<string>(),
    answer:
      options.answer ??
      ((day: string) =>
        RECORDED[day] === undefined
          ? Response.json({
              draw: 0,
              recordsTotal: 0,
              recordsFiltered: 0,
              data: [],
            })
          : Response.json(RECORDED[day])),
  }
  const http = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) =>
      Effect.sync(() => {
        idx.requests.push(url.href)
        return HttpClientResponse.fromWeb(
          request,
          idx.answer(url.searchParams.get("date") ?? "")
        )
      })
    )
  )
  // The most rows one ArchiveDb statement gave the code under test.
  let mostRows = 0
  const counted = Layer.effect(
    ArchiveDb,
    Effect.gen(function* () {
      const inner = yield* ArchiveDb
      return ArchiveDb.of({
        batch: (statements) =>
          Effect.tap(inner.batch(statements), (all) =>
            Effect.sync(() => {
              mostRows = Math.max(mostRows, ...all.map((each) => each.length))
            })
          ),
      })
    })
  ).pipe(Layer.provide(archive.layer))
  const layer = Layer.mergeAll(counted, closes.layer, http)
  // A sealed day's Day close of `code`.
  const sealed = (on: string, code: string, last: number, previous: number) => {
    closes.database
      .prepare(
        "INSERT INTO day_close (day, code, last, previous_close, open, high, low, value, volume, frequency, regular_value) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, 1, 1)"
      )
      .run(on, code, last, previous, last, last, last)
    closes.database
      .prepare("INSERT OR IGNORE INTO sealed_days (day) VALUES (?)")
      .run(on)
  }
  // Stockbit's reply kept and parsed, as an ingest does.
  const parsed = (
    reply: ReadonlyArray<unknown>,
    receivedAt = "2026-12-23T01:40:00.000Z"
  ) =>
    keepReply({
      _tag: "CorporateActionReply",
      protocolVersion: IngestProtocolVersion,
      type: "rightissue",
      year: 2026,
      receivedAt: DateTime.makeUnsafe(receivedAt),
      body: JSON.stringify({ data: { rightissue: reply }, message: "ok" }),
    }).pipe(Effect.flatMap(parseReply), Effect.provide(layer))
  const check = checkHeldAgainstIdx({ spacing: "0 millis" }).pipe(
    Effect.provide(layer)
  )
  const actions = () =>
    (
      archive.database
        .prepare(
          "SELECT code, ex_date AS exDate, status, factor FROM corporate_action ORDER BY ex_date"
        )
        .all() as unknown as ReadonlyArray<Stored>
    ).map((row) => ({
      ...row,
      factor: row.factor === null ? null : Math.round(row.factor * 1e6) / 1e6,
    }))
  const kept = () =>
    archive.database
      .prepare("SELECT day, body FROM idx_day_summary ORDER BY day")
      .all() as unknown as ReadonlyArray<{ day: string; body: string }>
  // The dates IDX gave nothing to keep for, and when each is asked again.
  const misses = () =>
    archive.database
      .prepare(
        "SELECT day, misses, next_read AS nextRead FROM idx_day_summary_miss ORDER BY day"
      )
      .all()
  return {
    idx,
    sealed,
    parsed,
    check,
    actions,
    kept,
    misses,
    archive,
    mostRows: () => mostRows,
  }
}

// The first Day close came after both ex-dates.
const dayClosesBegin = (closes: ReturnType<typeof setup>) => {
  closes.sealed("2026-12-22", "AADI", 9900, 9850)
}

// The `index`th of the codes a test makes up: QAAA, QAAB, and on.
const synthetic = (index: number) =>
  `Q${[676, 26, 1]
    .map((place) => String.fromCodePoint(65 + (Math.floor(index / place) % 26)))
    .join("")}`

// BMAS's rights issue as Stockbit lists it, for another code and ex-date.
const bmasLike = (code: string, exDate: string, id: string) => ({
  ...rows.find(({ company_symbol }) => company_symbol === "BMAS")!,
  company_symbol: code,
  rightissue_exdate: exDate,
  rightissue_id: id,
})

// IDX's summary of any date with BMAS's closes for each of `codes`: a close
// of 428 and a previous close of 418.
const summaryOf = (codes: ReadonlyArray<string>) => ({
  draw: 0,
  recordsTotal: codes.length,
  recordsFiltered: codes.length,
  data: codes.map((code) => ({
    ...summary20261124.data[0],
    StockCode: code,
    Previous: 418,
    Close: 428,
  })),
})

const dayAfter = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10)

describe("checking held corporate actions against IDX's day summaries", () => {
  it.effect(
    "an action whose dates predate the first Day close is checked against IDX's summaries of its cum date and ex-date, each kept raw",
    () =>
      Effect.gen(function* () {
        const run = setup()
        dayClosesBegin(run)
        yield* run.parsed(rows)
        assert.deepStrictEqual(
          run.actions().map(({ status }) => status),
          ["held", "held"]
        )

        yield* run.check
        assert.deepStrictEqual(run.actions(), [
          { code: "BAJA", exDate: "2026-09-28", status: "applied", factor: 1 },
          {
            code: "BMAS",
            exDate: "2026-11-24",
            status: "applied",
            factor: Math.round((BMAS_TERP / 428) * 1e6) / 1e6,
          },
        ])
        assert.deepStrictEqual([...run.idx.requests].sort(), [
          `${SUMMARY_URL}20260925`,
          `${SUMMARY_URL}20260928`,
          `${SUMMARY_URL}20261123`,
          `${SUMMARY_URL}20261124`,
        ])
        assert.deepStrictEqual(
          run.kept().map(({ day, body }) => [day, JSON.parse(body)]),
          [
            ["2026-09-25", summary20260925],
            ["2026-09-28", summary20260928],
            ["2026-11-23", summary20261123],
            ["2026-11-24", summary20261124],
          ]
        )
      })
  )

  it.effect(
    "terms IDX's previous close disagrees with stay held, and a date read once is reused, never read again",
    () =>
      Effect.gen(function* () {
        const run = setup()
        dayClosesBegin(run)
        // BMAS's terms with an exercise price of 250: a TERP of 403.74,
        // more than a tick from IDX's 418.
        yield* run.parsed(
          rows.map((row) =>
            row.company_symbol === "BMAS"
              ? { ...row, rightissue_price: 250 }
              : row
          )
        )
        yield* run.check
        assert.deepStrictEqual(
          run.actions().map(({ code, status }) => [code, status]),
          [
            ["BAJA", "applied"],
            ["BMAS", "held"],
          ]
        )
        assert.lengthOf(run.idx.requests, 4)

        yield* run.check
        assert.lengthOf(run.idx.requests, 4)
        assert.lengthOf(run.kept(), 4)
        assert.strictEqual(run.actions()[1]!.status, "held")
      })
  )

  it.effect(
    "only the date with no Day close is read: a sealed ex-date takes its own previous close",
    () =>
      Effect.gen(function* () {
        const run = setup()
        // The first Day close is BMAS's ex-date's.
        run.sealed("2026-11-24", "BMAS", 402, 418)
        yield* run.parsed(rows.filter((row) => row.company_symbol === "BMAS"))
        yield* run.check
        assert.deepStrictEqual(run.idx.requests, [`${SUMMARY_URL}20261123`])
        assert.strictEqual(run.actions()[0]!.status, "applied")
      })
  )

  it.effect(
    "a close from before an unsealed trading day is no cum close: IDX is asked for the cum date",
    () =>
      Effect.gen(function* () {
        const run = setup()
        // BMAS's last Day close is from months before its ex-date.
        run.sealed("2026-01-14", "BMAS", 900, 890)
        run.sealed("2026-11-24", "BMAS", 402, 418)
        yield* run.parsed(rows.filter((row) => row.company_symbol === "BMAS"))
        assert.strictEqual(run.actions()[0]!.status, "held")
        yield* run.check
        assert.deepStrictEqual(run.idx.requests, [`${SUMMARY_URL}20261123`])
        assert.deepStrictEqual(
          run.actions().map(({ status, factor }) => ({ status, factor })),
          [
            {
              status: "applied",
              factor: Math.round((BMAS_TERP / 428) * 1e6) / 1e6,
            },
          ]
        )
      })
  )

  it.effect(
    "a previous close from after an unsealed trading day is none of the ex-date's: IDX is asked for the ex-date",
    () =>
      Effect.gen(function* () {
        const run = setup()
        run.sealed("2026-11-23", "BMAS", 428, 438)
        // BMAS didn't trade on its sealed ex-date, and its next Day close
        // comes weeks later.
        run.sealed("2026-11-24", "AADI", 9900, 9850)
        run.sealed("2026-12-22", "BMAS", 300, 310)
        yield* run.parsed(rows.filter((row) => row.company_symbol === "BMAS"))
        yield* run.check
        assert.deepStrictEqual(run.idx.requests, [`${SUMMARY_URL}20261124`])
        assert.strictEqual(run.actions()[0]!.status, "applied")
      })
  )

  it.effect("an action held over Day closes it has is not sent to IDX", () =>
    Effect.gen(function* () {
      const run = setup()
      run.sealed("2026-11-23", "BMAS", 428, 438)
      // The Day close's previous close on the ex-date disagrees with the terms.
      run.sealed("2026-11-24", "BMAS", 402, 380)
      yield* run.parsed(rows.filter((row) => row.company_symbol === "BMAS"))
      yield* run.check
      assert.deepStrictEqual(run.idx.requests, [])
      assert.strictEqual(run.actions()[0]!.status, "held")
    })
  )

  it.effect(
    "IDX refusing ends the run with nothing kept, and the next run reads again",
    () =>
      Effect.gen(function* () {
        let refusing = true
        const run = setup({
          answer: (day) =>
            refusing
              ? new Response("<html>Just a moment...</html>", {
                  status: 403,
                  headers: { "content-type": "text/html" },
                })
              : Response.json(RECORDED[day]),
        })
        dayClosesBegin(run)
        yield* run.parsed(rows)
        yield* run.check
        assert.lengthOf(run.idx.requests, 1)
        assert.lengthOf(run.kept(), 0)
        assert.deepStrictEqual(
          run.actions().map(({ status }) => status),
          ["held", "held"]
        )

        refusing = false
        yield* run.check
        assert.deepStrictEqual(
          run.actions().map(({ status }) => status),
          ["applied", "applied"]
        )
      })
  )

  it.effect(
    "a summary that lists no code is not kept, so a run reads the date again once its wait is over",
    () =>
      Effect.gen(function* () {
        let empty = true
        const run = setup({
          answer: (day) =>
            empty
              ? Response.json({
                  draw: 0,
                  recordsTotal: 0,
                  recordsFiltered: 0,
                  data: [],
                })
              : Response.json(RECORDED[day]),
        })
        dayClosesBegin(run)
        yield* run.parsed(rows.filter((row) => row.company_symbol === "BAJA"))
        yield* run.check
        assert.lengthOf(run.kept(), 0)
        assert.strictEqual(run.actions()[0]!.status, "held")

        // IDX has both dates now. The next night's run doesn't ask yet.
        empty = false
        yield* TestClock.adjust("1 day")
        yield* run.check
        assert.lengthOf(run.idx.requests, 2)
        assert.lengthOf(run.kept(), 0)

        yield* TestClock.adjust("1 day")
        yield* run.check
        assert.lengthOf(run.idx.requests, 4)
        assert.lengthOf(run.kept(), 2)
        assert.strictEqual(run.actions()[0]!.status, "applied")
        assert.deepStrictEqual(run.misses(), [])
      })
  )

  it.effect(
    "a date IDX never has is asked for after 2 days, then 4, then 8, and a failed read waits as an empty one does",
    () =>
      Effect.gen(function* () {
        let failing = false
        const run = setup({
          answer: () =>
            failing
              ? new Response("Bad gateway", { status: 502 })
              : Response.json(summaryOf([])),
        })
        dayClosesBegin(run)
        yield* run.parsed(rows.filter((row) => row.company_symbol === "BAJA"))
        // The nights a run asked IDX, of 16 in a row.
        const asked: Array<number> = []
        for (let night = 0; night < 16; night++) {
          // From the third run on, IDX fails instead of answering empty.
          failing = night > 2
          const before = run.idx.requests.length
          yield* run.check
          if (run.idx.requests.length > before) asked.push(night)
          yield* TestClock.adjust("1 day")
        }
        assert.deepStrictEqual(asked, [0, 2, 6, 14])
        assert.deepStrictEqual(run.misses(), [
          { day: "2026-09-25", misses: 4, nextRead: "1970-01-31" },
          { day: "2026-09-28", misses: 4, nextRead: "1970-01-31" },
        ])
        assert.strictEqual(run.actions()[0]!.status, "held")
      })
  )

  it.effect(
    "what IDX's summaries applied stays applied when a later reply lists the same terms",
    () =>
      Effect.gen(function* () {
        const run = setup()
        dayClosesBegin(run)
        yield* run.parsed(rows)
        yield* run.check
        const applied = run.actions()
        assert.deepStrictEqual(
          applied.map(({ status }) => status),
          ["applied", "applied"]
        )
        // The next day's list names both again, unchanged.
        yield* run.parsed(rows, "2026-12-24T01:40:00.000Z")
        assert.deepStrictEqual(run.actions(), applied)
      })
  )

  it.effect(
    "a check never lands on terms a reply replaced while it read IDX",
    () =>
      Effect.gen(function* () {
        const bmas = rows.filter((row) => row.company_symbol === "BMAS")
        let corrected = false
        const run = setup({
          answer: (day) => {
            // Stockbit's correction is parsed while the check waits on IDX.
            if (!corrected) {
              corrected = true
              run.archive.database.exec(
                "UPDATE corporate_action SET exercise_price = 250 WHERE code = 'BMAS'"
              )
            }
            return Response.json(RECORDED[day])
          },
        })
        dayClosesBegin(run)
        yield* run.parsed(bmas)
        yield* run.check
        // The factor the check computed is the old terms': the corrected
        // ones stay held for the next run.
        assert.deepStrictEqual(
          run.actions().map(({ status, factor }) => ({ status, factor })),
          [{ status: "held", factor: null }]
        )
      })
  )

  it.effect(
    "a run holds one page of held actions at a time, however many are held",
    () =>
      Effect.gen(function* () {
        // One more than a page.
        const codes = Array.from({ length: CHECK_PAGE + 1 }, (_, index) =>
          synthetic(index)
        )
        const run = setup({
          answer: () => Response.json(summaryOf(codes)),
        })
        dayClosesBegin(run)
        yield* run.parsed(
          codes.map((code, index) =>
            bmasLike(code, "2026-11-24", String(20_000 + index))
          )
        )
        yield* run.check
        assert.deepStrictEqual(
          run.actions().filter(({ status }) => status !== "applied"),
          []
        )
        assert.lengthOf(run.actions(), CHECK_PAGE + 1)
        assert.isAtMost(run.mostRows(), CHECK_PAGE)
        // The page's two dates are read from IDX once, the next page's from
        // what was kept.
        assert.lengthOf(run.idx.requests, 2)
      })
  )

  it.effect(
    "a run reads at most 100 dates from IDX, and the next run goes on with the rest",
    () =>
      Effect.gen(function* () {
        const run = setup({
          answer: () => Response.json(summaryOf(["QAAA", "QAAB"])),
        })
        dayClosesBegin(run)
        // 30 Wednesdays of one code and 30 Fridays of another: each ex-date
        // and its cum date, some 120 dates.
        const weeks = Array.from({ length: 30 }, (_, week) => week)
        yield* run.parsed([
          ...weeks.map((week) =>
            bmasLike("QAAA", dayAfter("2026-01-07", week * 7), `3${week}`)
          ),
          ...weeks.map((week) =>
            bmasLike("QAAB", dayAfter("2026-01-09", week * 7), `4${week}`)
          ),
        ])
        yield* run.check
        assert.lengthOf(run.idx.requests, 100)
        const settled = run
          .actions()
          .filter(({ status }) => status === "applied").length
        assert.isAbove(settled, 0)
        assert.isBelow(settled, 60)

        yield* run.check
        assert.isAbove(run.idx.requests.length, 100)
        assert.strictEqual(
          new Set(run.idx.requests).size,
          run.idx.requests.length
        )
        assert.deepStrictEqual(
          run.actions().filter(({ status }) => status !== "applied"),
          []
        )
      })
  )

  it.effect(
    "more dates IDX has nothing for than a run reads don't keep the next night's run from the dates after them",
    () =>
      Effect.gen(function* () {
        // IDX has QAAC's two dates, and nothing for any other.
        const run = setup({
          answer: (day) =>
            Response.json(
              summaryOf(["20261123", "20261124"].includes(day) ? ["QAAC"] : [])
            ),
        })
        dayClosesBegin(run)
        // 30 Wednesdays of one code and 30 Fridays of another, each ex-date
        // and its cum date: some 120 dates, all before QAAC's.
        const weeks = Array.from({ length: 30 }, (_, week) => week)
        yield* run.parsed([
          ...weeks.map((week) =>
            bmasLike("QAAA", dayAfter("2026-01-07", week * 7), `3${week}`)
          ),
          ...weeks.map((week) =>
            bmasLike("QAAB", dayAfter("2026-01-09", week * 7), `4${week}`)
          ),
          bmasLike("QAAC", "2026-11-24", "50"),
        ])
        const qaac = () =>
          run.actions().find(({ code }) => code === "QAAC")?.status
        yield* run.check
        assert.lengthOf(run.idx.requests, 100)
        assert.strictEqual(qaac(), "held")

        // The next night's run.
        yield* TestClock.adjust("1 day")
        yield* run.check
        assert.strictEqual(qaac(), "applied")
        // It asked for no date the first night's run had nothing for.
        assert.strictEqual(
          new Set(run.idx.requests).size,
          run.idx.requests.length
        )
      })
  )

  it.effect("an admin's resolution is never checked again", () =>
    Effect.gen(function* () {
      const run = setup()
      dayClosesBegin(run)
      yield* run.parsed(rows)
      run.archive.database
        .prepare(
          "UPDATE corporate_action SET status = 'dismissed', resolved_by = 'admin@example.com' WHERE code = 'BMAS'"
        )
        .run()
      yield* run.check
      assert.deepStrictEqual(
        run.actions().map(({ code, status }) => [code, status]),
        [
          ["BAJA", "applied"],
          ["BMAS", "dismissed"],
        ]
      )
      assert.lengthOf(run.idx.requests, 2)
    })
  )
})
