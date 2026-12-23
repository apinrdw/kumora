import { assert, describe, it } from "@effect/vitest"
import { StockCode } from "@workspace/relay"
import { Conflict, jsonBytes, NotFound, Unauthorized } from "@workspace/server"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"

import { setCategoryParsing } from "@/server/admin/disclosures"
import {
  openedRegisterReportRun,
  parseRegisterReportsNow,
  registerReportsPage,
} from "@/server/admin/register-reports"
import { RunId } from "@/server/archive/run"
import { ArchiveWorkflow } from "@/server/archive/workflow"
import type { Mail } from "@/server/auth/mailer"
import { DisclosureKey, publishDateOf } from "@/server/disclosures/key"
import type { RegisterReportResult } from "@/server/register-reports/run-result"
import {
  RegisterReportParseWorkflow,
  scheduledRegisterReportRun,
} from "@/server/register-reports/runs"

import { plain } from "../../plain.ts"
import { fakeWorkflow } from "../archive/fake-workflow.ts"
import {
  latestRunId,
  REGISTER_REPORT_PARSE,
  seedRun,
  storedRun,
} from "../archive/runs.ts"
import {
  ADMIN_EMAIL,
  cookiesFrom,
  linkIn,
  post,
  seam,
  send,
} from "../auth/seam.ts"
import { editPdf } from "../holdings/pdf-of.ts"
import type { MemoryHoldingsDb } from "../holdings/memory-holdings-db.ts"
import { fixture, reportOf, reportsWorld } from "../register-reports/world.ts"

const headers = (cookie?: string) =>
  new Headers(cookie === undefined ? {} : { cookie })

const verified = (mails: ReadonlyArray<Mail>) =>
  Effect.fnUntraced(function* (email: string, name: string) {
    yield* post("/sign-up/email", {
      email,
      password: "correct horse",
      name,
      callbackURL: "/",
    })
    return cookiesFrom(yield* send(linkIn(mails.at(-1))))
  })

const adminPage = (mails: ReadonlyArray<Mail>) =>
  Effect.gen(function* () {
    const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
    return plain(yield* registerReportsPage(headers(cookie)))
  })

const PARTIAL: RegisterReportResult = {
  id: RunId.make("cron-2026-11-30"),
  trigger: "cron",
  startedAt: "2026-11-30T14:00:00.000Z",
  finishedAt: "2026-11-30T14:06:00.000Z",
  outcome: "partial",
  reportsParsed: 940,
  reportsPassedOver: 3,
  reportsFailed: 1,
  failures: [
    {
      disclosure: DisclosureKey.make("20261110101500-E009/TYRE"),
      stockCode: StockCode.make("TYRE"),
      message: "The PDF has over 100 pages",
    },
  ],
  more: false,
  error: null,
}

const reports = () => {
  const auth = seam()
  const world = reportsWorld()
  const workflow = fakeWorkflow()
  return {
    ...world,
    mails: auth.mails,
    workflow,
    layer: Layer.mergeAll(
      auth.layer,
      world.bucket.layer,
      world.db.layer,
      world.holdings.layer,
      Layer.effect(
        RegisterReportParseWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(workflow.layer))
    ),
  }
}

// A parsed classification report of `date` that lists `stocks`.
const seedListed = (
  { database }: MemoryHoldingsDb,
  date: string,
  stocks: ReadonlyArray<string>
) => {
  database
    .prepare(
      "INSERT INTO classification_month (data_date, sha256, parser_version, parsed_at) " +
        "VALUES (?, 'x', 1, '2026-11-14T13:00:00.000Z')"
    )
    .run(date)
  const stock = database.prepare(
    "INSERT INTO classification_stock_month VALUES (?, ?, 'PT X Tbk', 1)"
  )
  for (const code of stocks) stock.run(date, code)
}

// What a run's read of a report left.
const seedRead = (
  { database }: MemoryHoldingsDb,
  disclosure: string,
  stock: string | null,
  outcome: "parsed" | "failed",
  period: string
) =>
  database
    .prepare(
      "INSERT INTO register_report_read (disclosure_key, day, stock_code, " +
        "outcome, period, message, parser_version, read_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, 1, '2026-12-01T14:00:00.000Z')"
    )
    .run(
      disclosure,
      publishDateOf(disclosure),
      stock,
      outcome,
      period,
      outcome === "failed" ? "It broke" : null
    )

// The i-th of a thousand stock codes.
const codeOf = (i: number) =>
  [17576, 676, 26, 1]
    .map((place) => String.fromCharCode(65 + (Math.floor(i / place) % 26)))
    .join("")

// 1 December 2026, 21:00 WIB.
const NOW = Date.parse("2026-12-01T14:00:00.000Z")

describe("the register reports admin page", () => {
  it.effect("is an admin's alone", () => {
    const { layer, mails } = reports()
    return Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* Effect.flip(registerReportsPage(headers())),
        new Unauthorized({
          redirectTo: "/sign-in?redirect=%2Fadmin%2Fdisclosures",
        })
      )
      const cookie = yield* verified(mails)("ayu@example.com", "Ayu")
      const error = yield* Effect.flip(registerReportsPage(headers(cookie)))
      assert.strictEqual(error._tag, "NotFound")
    }).pipe(Effect.provide(layer))
  })
})

describe("a register-report parse run the run log opens", () => {
  it.effect("is an admin's alone", () => {
    const { layer, mails, db } = reports()
    seedRun(db, REGISTER_REPORT_PARSE, PARTIAL, { latest: true })
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)("ayu@example.com", "Ayu")
      assert.strictEqual(
        (yield* Effect.flip(openedRegisterReportRun(headers(), PARTIAL.id)))
          ._tag,
        "Unauthorized"
      )
      assert.deepStrictEqual(
        yield* Effect.flip(
          openedRegisterReportRun(headers(cookie), PARTIAL.id)
        ),
        new NotFound({ message: "" })
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("has its whole record, and is gone once it isn't recorded", () => {
    const { layer, mails, db } = reports()
    seedRun(db, REGISTER_REPORT_PARSE, PARTIAL)
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW)
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const opened = yield* openedRegisterReportRun(headers(cookie), PARTIAL.id)
      assert.deepStrictEqual(plain(opened), {
        run: {
          result: plain(PARTIAL),
          inProgress: false,
          workflowStatus: null,
        },
        now: "2026-12-01T14:00:00.000Z",
      })
      assert.strictEqual(
        (yield* Effect.flip(
          openedRegisterReportRun(headers(cookie), RunId.make("cron-gone"))
        ))._tag,
        "NotFound"
      )
    }).pipe(Effect.provide(layer))
  })
})

describe("the register-report coverage", () => {
  it.effect(
    "has every period from April 2026 to last month, newest first",
    () => {
      const { layer, mails } = reports()
      return Effect.gen(function* () {
        yield* TestClock.setTime(NOW)
        const { coverage } = yield* adminPage(mails)
        assert.deepStrictEqual(
          coverage.map(({ period }) => period),
          [
            "2026-11",
            "2026-10",
            "2026-09",
            "2026-08",
            "2026-07",
            "2026-06",
            "2026-05",
            "2026-04",
          ]
        )
        // Its listed stocks aren't known, so neither is which are missing.
        assert.deepStrictEqual(coverage[0], {
          period: "2026-11",
          listed: null,
          parsed: [],
          failed: [],
          missing: null,
        })
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "names the period's companies parsed, failed and missing, against the stocks listed in it",
    () => {
      const { layer, mails, holdings, publish, archive, parse } = reports()
      publish(reportOf("AADI"), fixture("aadi-2026-10"))
      publish(reportOf("BISI"), fixture("bisi-2026-10"))
      publish(reportOf("BATA"), fixture("bata-2026-09-browser"))
      // No register report, filed as one: the month it reports isn't known.
      publish(reportOf("TYRE"), fixture("aadi-letter"))
      // Neither is a company's report of a period: the month before the
      // table's first, and another filing.
      publish(reportOf("BBCA"), fixture("bbca-2026-03"))
      publish(
        reportOf("BIPI", { title: "Perubahan Struktur Pemegang Saham" }),
        fixture("bipi-structure")
      )
      seedListed(holdings, "2026-10-30", [
        "ZZZZ",
        "TYRE",
        "AADI",
        "BTEL",
        "BBCA",
        "BIPI",
      ])
      seedListed(holdings, "2026-09-30", ["AADI", "BATA"])
      return Effect.gen(function* () {
        // Its heading and period read, and its table doesn't.
        publish(
          reportOf("BTEL"),
          yield* editPdf(fixture("asii-2026-10"), (content) =>
            content.replace("(Alamat)", "(Domisili)")
          )
        )
        yield* archive()
        yield* parse
        const { coverage } = yield* adminPage(mails)
        // BISI isn't in the month's list, and its report is still parsed.
        assert.deepStrictEqual(
          coverage.find(({ period }) => period === "2026-10"),
          {
            period: "2026-10",
            listed: 6,
            parsed: ["AADI", "BISI"],
            failed: [
              {
                message:
                  "Column 3 of the ultimate-beneficial-owner table isn't labelled Alamat",
                periodUnread: false,
                companies: ["BTEL"],
              },
              {
                message: "The file isn't headed as a register report",
                periodUnread: true,
                companies: ["TYRE"],
              },
            ],
            missing: ["BBCA", "BIPI", "ZZZZ"],
          }
        )
        assert.deepStrictEqual(
          coverage.find(({ period }) => period === "2026-09"),
          {
            period: "2026-09",
            listed: 2,
            parsed: ["BATA"],
            failed: [],
            missing: ["AADI"],
          }
        )
      }).pipe(Effect.provide(layer))
    }
  )

  const twice = (
    first: "parsed" | "failed",
    second: "parsed" | "failed",
    shown: "parsed" | "failed"
  ) =>
    it.effect(
      `counts a company whose report ${first} and whose correction ${second} as ${shown}`,
      () => {
        const { layer, mails, holdings } = reports()
        seedListed(holdings, "2026-10-30", ["AADI"])
        // The correction is stored first, as a backfill would.
        seedRead(holdings, "20261112090000-K", "AADI", second, "2026-10")
        seedRead(holdings, "20261110090000-A", "AADI", first, "2026-10")
        return Effect.gen(function* () {
          yield* TestClock.setTime(NOW)
          const { coverage } = yield* adminPage(mails)
          const october = coverage.find(({ period }) => period === "2026-10")
          assert.deepStrictEqual(
            october?.parsed,
            shown === "parsed" ? ["AADI"] : []
          )
          assert.lengthOf(october?.failed ?? [], shown === "failed" ? 1 : 0)
          assert.deepStrictEqual(october?.missing, [])
        }).pipe(Effect.provide(layer))
      }
    )
  twice("failed", "parsed", "parsed")
  twice("parsed", "failed", "failed")

  it.effect(
    "names a failed report by its disclosure when IDX names no stock, and groups companies by reason",
    () => {
      const { layer, mails, holdings } = reports()
      for (const code of ["TYRE", "AADI"])
        seedRead(holdings, `20261110-${code}`, code, "failed", "2026-10")
      seedRead(holdings, "20261110090000-X/1", null, "failed", "2026-10")
      return Effect.gen(function* () {
        yield* TestClock.setTime(NOW)
        const { coverage } = yield* adminPage(mails)
        assert.deepStrictEqual(
          coverage.find(({ period }) => period === "2026-10")?.failed,
          [
            {
              message: "It broke",
              periodUnread: false,
              companies: ["20261110090000-X/1", "AADI", "TYRE"],
            },
          ]
        )
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "counts a failed report of a month yet to come in the month before its publish day's",
    () => {
      const { layer, mails, holdings } = reports()
      seedRead(holdings, "20261110090000-A", "AADI", "failed", "2062-10")
      seedRead(holdings, "20261110090000-B", "BISI", "failed", "9999-12")
      return Effect.gen(function* () {
        yield* TestClock.setTime(NOW)
        const { coverage } = yield* adminPage(mails)
        assert.lengthOf(coverage, 8)
        assert.deepStrictEqual(coverage[0]?.period, "2026-11")
        assert.deepStrictEqual(
          coverage.find(({ period }) => period === "2026-10")?.failed,
          [
            {
              message: "It broke",
              periodUnread: true,
              companies: ["AADI", "BISI"],
            },
          ]
        )
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect("shows a period already read before its month ended", () => {
    const { layer, mails, holdings } = reports()
    seedRead(holdings, "20261201090000-A", "AADI", "parsed", "2026-12")
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW)
      const { coverage } = yield* adminPage(mails)
      assert.deepStrictEqual(coverage[0]?.period, "2026-12")
      assert.deepStrictEqual(coverage[0]?.parsed, ["AADI"])
      assert.deepStrictEqual(coverage[1]?.period, "2026-11")
    }).pipe(Effect.provide(layer))
  })

  it.effect("takes the listed stocks from the month's newest report", () => {
    const { layer, mails, holdings } = reports()
    seedListed(holdings, "2026-10-29", ["AADI", "GONE"])
    seedListed(holdings, "2026-10-30", ["AADI"])
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW)
      const { coverage } = yield* adminPage(mails)
      assert.deepStrictEqual(
        coverage.find(({ period }) => period === "2026-10")?.missing,
        ["AADI"]
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "keeps the newest five years, of a thousand companies, within 512 KiB",
    () => {
      const { layer, mails, holdings } = reports()
      const months = Array.from({ length: 72 }, (_, i) =>
        new Date(Date.UTC(2026, 3 + i, 1)).toISOString().slice(0, 7)
      )
      holdings.database.exec("BEGIN")
      for (const month of months) {
        seedListed(
          holdings,
          `${month}-28`,
          Array.from({ length: 1000 }, (_, i) => codeOf(i))
        )
        for (let i = 0; i < 900; i++)
          seedRead(
            holdings,
            `${month.replace("-", "")}28090000-${codeOf(i)}`,
            codeOf(i),
            i < 20 ? "failed" : "parsed",
            month
          )
      }
      holdings.database.exec("COMMIT")
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2032-04-05T00:00:00.000Z"))
        const { coverage } = yield* adminPage(mails)
        assert.lengthOf(coverage, 60)
        assert.strictEqual(coverage[0]?.period, "2032-03")
        assert.lengthOf(coverage[0]?.missing ?? [], 100)
        assert.lengthOf(coverage[0]?.parsed ?? [], 880)
        assert.isAtMost(yield* jsonBytes(coverage), 512 * 1024)
      }).pipe(Effect.provide(layer))
    },
    { timeout: 60_000 }
  )

  it.effect(
    "keeps the newest 2,000 companies of each of five years' months, within 4 MiB",
    () => {
      const { layer, mails, holdings } = reports()
      // Each month lists 2,000 stocks and has a read of 2,050 others', its last
      // 40 failed, so every list is at its most.
      holdings.database.exec(`
        CREATE TEMP TABLE month AS WITH RECURSIVE n(at) AS (
          SELECT 0 UNION ALL SELECT at + 1 FROM n WHERE at < 59
        ) SELECT strftime('%Y-%m', '2027-04-01', '+' || at || ' months') AS month
        FROM n;
        CREATE TEMP TABLE stock AS WITH RECURSIVE n(at) AS (
          SELECT 0 UNION ALL SELECT at + 1 FROM n WHERE at < 2049
        ) SELECT at, printf('%04d', at) AS code FROM n;
        INSERT INTO classification_month
          (data_date, sha256, parser_version, parsed_at)
          SELECT month || '-28', 'x', 1, '2026-11-14T13:00:00.000Z' FROM month;
        INSERT INTO classification_stock_month
          SELECT month || '-28', 'L' || code, 'PT X Tbk', 1
          FROM month, stock WHERE at < 2000;
        INSERT INTO register_report_read (disclosure_key, day, stock_code,
          outcome, period, message, parser_version, read_at)
          SELECT replace(month, '-', '') || '28090000-' || code, month || '-28',
            'R' || code, iif(at < 2010, 'parsed', 'failed'), month,
            iif(at < 2010, NULL, 'It broke'), 1, '2026-12-01T14:00:00.000Z'
          FROM month, stock;
        DROP TABLE month; DROP TABLE stock;`)
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2032-04-05T00:00:00.000Z"))
        const { coverage } = yield* adminPage(mails)
        assert.lengthOf(coverage, 60)
        assert.deepStrictEqual(
          [coverage[0]?.period, coverage[59]?.period],
          ["2032-03", "2027-04"]
        )
        for (const { parsed, failed, missing, listed } of coverage) {
          assert.strictEqual(listed, 2000)
          assert.lengthOf(missing ?? [], 2000)
          // The 50 first published are left out.
          assert.lengthOf(parsed, 1960)
          assert.strictEqual(parsed[0], "R0050")
          assert.lengthOf(failed[0]?.companies ?? [], 40)
        }
        assert.isAtMost(yield* jsonBytes(coverage), 4 * 1024 * 1024)
      }).pipe(Effect.provide(layer))
    },
    { timeout: 60_000 }
  )
})

describe("Parse now", () => {
  it.effect("is an admin's alone", () => {
    const { layer, mails, workflow } = reports()
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)("ayu@example.com", "Ayu")
      for (const from of [headers(), headers(cookie)])
        yield* Effect.flip(parseRegisterReportsNow(from))
      assert.strictEqual(workflow.instances.size, 0)
    }).pipe(Effect.provide(layer))
  })

  it.effect("starts an admin run named by the time, and no second one", () => {
    const { layer, mails, workflow, db } = reports()
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      yield* TestClock.setTime(NOW)
      const id = `admin-${NOW}`
      assert.deepStrictEqual(yield* parseRegisterReportsNow(headers(cookie)), {
        id,
      })
      assert.deepStrictEqual(workflow.instances.get(id)?.options.params, {
        trigger: "admin",
      })
      assert.deepInclude(storedRun(db, REGISTER_REPORT_PARSE, id), {
        outcome: "running",
        trigger: "admin",
      })
      // The same millisecond's id, then a later one.
      for (const wait of [0, 1000]) {
        yield* TestClock.adjust(wait)
        assert.deepStrictEqual(
          yield* Effect.flip(parseRegisterReportsNow(headers(cookie))),
          new Conflict({ message: "A parse run is in progress." })
        )
      }
      assert.deepStrictEqual([...workflow.instances.keys()], [id])
      assert.strictEqual(latestRunId(db, REGISTER_REPORT_PARSE), id)
    }).pipe(Effect.provide(layer))
  })

  for (const status of ["running", "waitingForPause", "paused"] as const)
    it.effect(`is refused while the cron's run is ${status}`, () => {
      const { layer, mails, workflow, db } = reports()
      const running = {
        ...PARTIAL,
        finishedAt: null,
        outcome: "running",
      } as const
      seedRun(db, REGISTER_REPORT_PARSE, running, { latest: true })
      workflow.instances.set(running.id, {
        options: {
          id: running.id,
          params: { trigger: "cron" },
          retention: { successRetention: "30 days", errorRetention: "30 days" },
        },
        status,
      })
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        yield* TestClock.setTime(NOW)
        assert.deepStrictEqual(
          yield* Effect.flip(parseRegisterReportsNow(headers(cookie))),
          new Conflict({ message: "A parse run is in progress." })
        )
        assert.deepStrictEqual([...workflow.instances.keys()], [running.id])
      }).pipe(Effect.provide(layer))
    })
})

describe("parsing register reports", () => {
  const switched = (cookie: string, parsing: boolean) =>
    setCategoryParsing(headers(cookie), {
      category: "register-report",
      parsing,
    })

  it.effect(
    "off, starts no scheduled run and refuses Parse now, keeping the rows; on again, reads the backlog",
    () => {
      const w = reports()
      return Effect.gen(function* () {
        const cookie = yield* verified(w.mails)(ADMIN_EMAIL, "Adi")
        w.publish(reportOf("BBCA"), fixture("bbca-2026-04"))
        yield* w.archive()
        yield* w.parse

        yield* switched(cookie, false)
        w.publish(
          reportOf("BYAN", { stamp: "20261124101500" }),
          fixture("byan-2026-10")
        )
        yield* w.archive()
        yield* TestClock.setTime(NOW)
        yield* scheduledRegisterReportRun(NOW)
        assert.deepStrictEqual(
          yield* Effect.flip(parseRegisterReportsNow(headers(cookie))),
          new Conflict({ message: "Parsing register reports is off." })
        )
        assert.strictEqual(w.workflow.instances.size, 0)
        assert.deepStrictEqual(
          w.reports().map(({ stock_code }) => stock_code),
          ["BBCA"]
        )

        yield* switched(cookie, true)
        yield* scheduledRegisterReportRun(NOW)
        assert.deepStrictEqual(
          [...w.workflow.instances.values()].map(
            ({ options }) => options.params
          ),
          [{ trigger: "cron" }]
        )
        assert.deepInclude(yield* w.parse, { reportsParsed: 1 })
        assert.deepStrictEqual(
          w.reports().map(({ stock_code }) => stock_code),
          ["BBCA", "BYAN"]
        )
      }).pipe(Effect.provide(w.layer))
    }
  )

  it.effect("is an admin's alone to switch", () => {
    const w = reports()
    return Effect.gen(function* () {
      const cookie = yield* verified(w.mails)("ayu@example.com", "Ayu")
      for (const from of [undefined, cookie]) {
        const failure = yield* Effect.flip(
          setCategoryParsing(headers(from), {
            category: "register-report",
            parsing: false,
          })
        )
        assert.notInstanceOf(failure, Conflict)
      }
      yield* TestClock.setTime(NOW)
      yield* scheduledRegisterReportRun(NOW)
      assert.strictEqual(w.workflow.instances.size, 1)
    }).pipe(Effect.provide(w.layer))
  })
})
