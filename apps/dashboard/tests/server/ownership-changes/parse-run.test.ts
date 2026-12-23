import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { CATEGORY_RULES } from "@/server/disclosures/disclosure-category"
import { MAX_CHANGES_PER_RUN } from "@/server/ownership-changes/parse-run"

import { pathOf } from "../disclosures/fake-idx.ts"
import { recorded, TEST_KEY } from "./fake-xai.ts"
import { changeOf, changesWorld } from "./world.ts"

describe("the ownership-change parse run", () => {
  it.effect("reads each ownership change into its holders' rows", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("JSMR"))
      w.xai.replies.set("jsmr.pdf", recorded("jsmr"))
      yield* w.archive()

      const result = yield* w.parse

      assert.deepInclude(result, {
        outcome: "complete",
        changesParsed: 1,
        changesNotAddingUp: 0,
        changesFailed: 0,
        changesWaiting: 0,
        costTicks: 91_418_500,
        failures: [],
        more: false,
        error: null,
      })
      assert.deepStrictEqual(w.changes(), [
        {
          stock_code: "JSMR",
          day: "2026-11-24",
          published_at: "2026-11-24T03:15:00.000Z",
          path: pathOf("jsmr.pdf"),
          adds_up: 1,
          parser_version: "grok-4.3/1",
        },
      ])
      assert.deepStrictEqual(w.holders("JSMR"), [
        {
          number: 1,
          holder: "Mohamad Agus Setiawan",
          holder_key: "AGUS MOHAMAD SETIAWAN",
          director_or_commissioner: 1,
          shares_before: 161_300,
          shares_after: 260_300,
          percent_before: 0.00222,
          percent_after: 0.003586,
          adds_up: 1,
        },
      ])
      assert.deepStrictEqual(
        w.transactions("JSMR").map((row) => Object.values(row)),
        [
          [1, 1, "buy", "direct", 80_000, 4173.325, "2023-10-31", "Investasi"],
          [1, 2, "buy", "direct", 10_000, 4190, "2023-11-01", "Investasi"],
          [1, 3, "buy", "direct", 9000, 4180, "2023-11-02", "Investasi"],
        ]
      )
      assert.deepStrictEqual(w.reads(), [
        {
          stock_code: "JSMR",
          outcome: "parsed",
          message: null,
          parser_version: "grok-4.3/1",
          cost_ticks: 91_418_500,
        },
      ])
      assert.deepStrictEqual(w.spend(), [
        {
          day: "2026-12-01",
          path: pathOf("jsmr.pdf"),
          parser_version: "grok-4.3/1",
          cost_ticks: 91_418_500,
        },
      ])
    })
  )

  it.effect(
    "sends xAI the PDF itself, with the approved model and schema",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("JSMR"))
        w.xai.replies.set("jsmr.pdf", recorded("jsmr"))
        yield* w.archive()

        yield* w.parse

        assert.deepStrictEqual(
          w.xai.requests.map(({ method, path, fileName }) =>
            [method, path, fileName ?? null].join(" ")
          ),
          [
            "POST /v1/files jsmr.pdf",
            "POST /v1/responses ",
            "DELETE /v1/files/file-1 ",
          ]
        )
        assert.isTrue(
          w.xai.requests.every(
            ({ authorization }) => authorization === `Bearer ${TEST_KEY}`
          )
        )
        const body = w.xai.requests[1]?.body as Record<string, unknown>
        assert.deepInclude(body, { model: "grok-4.3", store: false })
        assert.deepInclude(
          (body["text"] as { format: Record<string, unknown> }).format,
          { type: "json_schema", name: "ownership_change", strict: true }
        )
        assert.deepStrictEqual(w.xai.held, new Set())
      })
  )

  it.effect("reads an AKSes form, whose one file isn't listed as main", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publishAkses(changeOf("UVCR"))
      w.xai.replies.set("uvcr.pdf", recorded("uvcr"))
      yield* w.archive()

      assert.deepInclude(yield* w.parse, {
        outcome: "complete",
        changesParsed: 1,
      })
      assert.deepInclude(w.holders("UVCR")[0], {
        holder: "TRIMEGAH SUMBER MAS",
        shares_before: 862_057_467,
        shares_after: 824_557_467,
        adds_up: 1,
      })
    })
  )

  it.effect("takes an other transaction either way", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("TRIS"))
      w.xai.replies.set("tris.pdf", recorded("tris"))
      yield* w.archive()

      assert.deepInclude(yield* w.parse, {
        changesParsed: 1,
        changesNotAddingUp: 0,
      })
      assert.deepInclude(w.changes()[0], { adds_up: 1 })
    })
  )

  it.effect("keeps the rows of an answer that doesn't add up, marked", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      // The filing shows 4,615 shares bought, where before and after differ
      // by 461,500.
      w.publish(changeOf("BJTM"))
      w.xai.replies.set("bjtm.pdf", recorded("bjtm"))
      yield* w.archive()

      assert.deepInclude(yield* w.parse, {
        outcome: "complete",
        changesParsed: 1,
        changesNotAddingUp: 1,
        changesFailed: 0,
      })
      assert.deepInclude(w.changes()[0], { stock_code: "BJTM", adds_up: 0 })
      assert.deepInclude(w.holders("BJTM")[0], {
        shares_before: 1_397_100,
        shares_after: 1_858_600,
        adds_up: 0,
      })
      assert.deepInclude(w.transactions("BJTM")[0], { shares: 4615 })
    })
  )

  it.effect("marks a date that isn't real, or is after the disclosure's", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      const { text, costTicks } = recorded("jsmr")
      w.publish(changeOf("JSMR"))
      w.publish(changeOf("JSMF", { number: "LK/JSMF" }))
      w.xai.replies.set("jsmr.pdf", {
        text: text.replace("2023-11-01", "2023-02-30"),
        costTicks,
      })
      w.xai.replies.set("jsmf.pdf", {
        text: text.replace("2023-11-01", "2026-11-25"),
        costTicks,
      })
      yield* w.archive()

      assert.deepInclude(yield* w.parse, { changesNotAddingUp: 2 })
      assert.deepStrictEqual(
        w.changes().map(({ adds_up }) => adds_up),
        [0, 0]
      )
    })
  )

  it.effect("reads the other files when the main one holds no figures", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("HMSP", { files: ["hmsp.pdf", "hmsp-2.pdf"] }))
      w.xai.replies.set("hmsp.pdf", recorded("hmsp"))
      w.xai.replies.set("hmsp-2.pdf", recorded("hmsp-2"))
      yield* w.archive()

      assert.deepInclude(yield* w.parse, {
        changesParsed: 1,
        costTicks: 36_336_000 + 41_973_500,
      })
      assert.deepInclude(w.changes()[0], { path: pathOf("hmsp-2.pdf") })
      assert.deepStrictEqual(
        w
          .transactions("HMSP")
          .map(({ kind, shares, purpose }) => [kind, shares, purpose]),
        [["other", 250, "waris"]]
      )
      assert.deepStrictEqual(
        w.spend().map(({ path }) => path),
        [pathOf("hmsp.pdf"), pathOf("hmsp-2.pdf")]
      )
    })
  )

  it.effect("fails one whose files hold no figures at all", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("HMSP"))
      w.xai.replies.set("hmsp.pdf", recorded("hmsp"))
      yield* w.archive()

      const result = yield* w.parse

      assert.deepInclude(result, {
        outcome: "partial",
        changesParsed: 0,
        changesFailed: 1,
      })
      assert.deepStrictEqual(w.changes(), [])
      assert.deepInclude(w.reads()[0], {
        outcome: "failed",
        message: "Grok found no figures in its files",
        cost_ticks: 36_336_000,
      })
    })
  )

  it.effect("fails an answer that isn't the schema's, and stores no rows", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("JSMR"))
      w.publish(changeOf("BJTM"))
      w.xai.replies.set("jsmr.pdf", recorded("jsmr"))
      w.xai.replies.set("bjtm.pdf", {
        text: '{"reports":[{"holder":"R ARIEF WICAKSONO"}]}',
        costTicks: 5_000_000,
      })
      yield* w.archive()

      const result = yield* w.parse

      assert.deepInclude(result, {
        outcome: "partial",
        changesParsed: 1,
        changesFailed: 1,
        changesWaiting: 0,
      })
      assert.deepStrictEqual(
        result.failures.map(({ stockCode, message }) => [stockCode, message]),
        [["BJTM", "Grok's answer for bjtm.pdf isn't the schema's"]]
      )
      assert.deepStrictEqual(
        w.changes().map(({ stock_code }) => stock_code),
        ["JSMR"]
      )
      assert.deepStrictEqual(
        w
          .reads()
          .map(({ stock_code, outcome, cost_ticks }) => [
            stock_code,
            outcome,
            cost_ticks,
          ]),
        [
          ["BJTM", "failed", 5_000_000],
          ["JSMR", "parsed", 91_418_500],
        ]
      )
    })
  )

  it.effect("leaves one for the next run while xAI refuses", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("JSMR"))
      w.xai.replies.set("jsmr.pdf", { status: 503 })
      yield* w.archive()

      const result = yield* w.parse

      assert.deepInclude(result, {
        outcome: "partial",
        changesParsed: 0,
        changesFailed: 0,
        changesWaiting: 1,
      })
      assert.deepStrictEqual(
        result.failures.map(({ message }) => message),
        ["xAI's answer answered 503: refused"]
      )
      assert.deepStrictEqual(w.reads(), [])
      assert.deepStrictEqual(w.xai.held, new Set())

      w.xai.replies.set("jsmr.pdf", recorded("jsmr"))
      assert.deepInclude(yield* w.parse, {
        outcome: "complete",
        changesParsed: 1,
      })
    })
  )

  it.effect("sends nothing where the stage binds no key", () =>
    Effect.gen(function* () {
      const w = changesWorld({ key: false })
      w.publish(changeOf("JSMR"))
      yield* w.archive()

      const result = yield* w.parse

      assert.deepInclude(result, { outcome: "partial", changesWaiting: 1 })
      assert.deepStrictEqual(
        result.failures.map(({ message }) => message),
        ["Only Production reads with xAI"]
      )
      assert.deepStrictEqual(w.xai.requests, [])
    })
  )

  it.effect("reads one once, newest first, and none still on older rules", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(changeOf("JSMR"))
      w.publish(changeOf("TRIS", { stamp: "20261125101500" }))
      w.xai.replies.set("jsmr.pdf", recorded("jsmr"))
      w.xai.replies.set("tris.pdf", recorded("tris"))
      yield* w.archive()

      yield* w.parse
      assert.deepStrictEqual(
        w.xai.requests
          .filter(({ fileName }) => fileName !== undefined)
          .map(({ fileName }) => fileName),
        ["tris.pdf", "jsmr.pdf"]
      )
      w.xai.requests.length = 0
      assert.deepInclude(yield* w.parse, {
        outcome: "complete",
        changesParsed: 0,
      })
      assert.deepStrictEqual(w.xai.requests, [])

      const later = changesWorld()
      later.publish(changeOf("JSMR"))
      yield* later.archive()
      later.olderRules()
      assert.deepInclude(yield* later.parse, { changesParsed: 0 })
      assert.deepStrictEqual(later.xai.requests, [])
    })
  )

  it.effect(
    "stops reading at the day's spend cap, and reads on the next day",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("JSMR"))
        w.publish(changeOf("TRIS", { stamp: "20261125101500" }))
        // $3, the cap, in ticks of 1e-10 USD.
        w.xai.replies.set("tris.pdf", { ...recorded("tris"), costTicks: 3e10 })
        w.xai.replies.set("jsmr.pdf", recorded("jsmr"))
        yield* w.archive()
        const read = () =>
          w.xai.requests.flatMap(({ fileName }) => fileName ?? [])

        // 1 December, 21:00 WIB.
        assert.deepInclude(yield* w.parse, {
          outcome: "partial",
          changesParsed: 1,
          changesWaiting: 0,
          changesOverCap: 1,
          failures: [],
          costTicks: 3e10,
        })
        assert.deepStrictEqual(read(), ["tris.pdf"])

        // 23:59 WIB, the same day.
        assert.deepInclude(yield* w.parseAt("2026-12-01T16:59:00Z"), {
          outcome: "partial",
          changesParsed: 0,
          changesOverCap: 1,
        })
        assert.deepStrictEqual(read(), ["tris.pdf"])

        // 2 December, 00:01 WIB.
        assert.deepInclude(yield* w.parseAt("2026-12-01T17:01:00Z"), {
          outcome: "complete",
          changesParsed: 1,
          changesOverCap: 0,
        })
        assert.deepStrictEqual(read(), ["tris.pdf", "jsmr.pdf"])
      })
  )

  it.effect(
    "reads every change again under a new parser version, a run's bound at a time, new ones first",
    () =>
      Effect.gen(function* () {
        const w = changesWorld()
        w.publish(changeOf("JSMR"))
        w.xai.replies.set("jsmr.pdf", recorded("jsmr"))
        yield* w.archive()
        // Read before, by an older parser version, on 20 November.
        const older = Array.from(
          { length: MAX_CHANGES_PER_RUN + 1 },
          (_, n) => `20261120101500-LK/${String(n).padStart(4, "0")}`
        )
        for (const [n, key] of older.entries()) {
          w.db.database
            .prepare(
              "INSERT INTO disclosure_version (disclosure_key, language, " +
                "day, object_key, stored_at, run_id, stock_code, title, " +
                "fields, category, category_rules) VALUES (?, 'id', " +
                "'2026-11-20', 'x', '', 'r', 'BBCA', 't', 'read', " +
                "'ownership-change', ?)"
            )
            .run(key, CATEGORY_RULES)
          w.db.database
            .prepare(
              "INSERT INTO disclosure_attachment (disclosure_key, path, " +
                "day, object_key, stored_at, is_main) VALUES (?, '/a.pdf', " +
                "'2026-11-20', ?, '', 1)"
            )
            .run(key, `files/${n}`)
          w.holdings.database
            .prepare(
              "INSERT INTO ownership_change_read (disclosure_key, day, " +
                "stock_code, outcome, message, parser_version, cost_ticks, " +
                "read_at) VALUES (?, '2026-11-20', 'BBCA', 'parsed', NULL, " +
                "'grok-4.2/1', 0, '')"
            )
            .run(key)
        }
        const versions = () =>
          new Map(
            w.holdings.database
              .prepare(
                "SELECT disclosure_key AS key, parser_version AS version " +
                  "FROM ownership_change_read"
              )
              .all()
              .map((row) => {
                const { key, version } = row as Record<string, string>
                return [key, version]
              })
          )

        assert.deepInclude(yield* w.parse, {
          changesParsed: 1,
          changesFailed: MAX_CHANGES_PER_RUN - 1,
          more: true,
        })
        assert.deepStrictEqual(
          w.xai.requests.flatMap(({ fileName }) => fileName ?? []),
          ["jsmr.pdf"]
        )
        const first = versions()
        assert.strictEqual(first.get("20261124101500-LK/JSMR"), "grok-4.3/1")
        // The oldest two wait for the next run, on the older version.
        assert.deepStrictEqual(older.map((key) => first.get(key)).slice(0, 3), [
          "grok-4.2/1",
          "grok-4.2/1",
          "grok-4.3/1",
        ])

        assert.deepInclude(yield* w.parse, {
          changesParsed: 0,
          changesFailed: 2,
          more: false,
        })
        assert.isTrue(
          [...versions().values()].every((version) => version === "grok-4.3/1")
        )
      }),
    { timeout: 30_000 }
  )

  it.effect("reads no disclosure of another category", () =>
    Effect.gen(function* () {
      const w = changesWorld()
      w.publish(
        changeOf("BBCA", { title: "Laporan Bulanan Registrasi Pemegang Efek" })
      )
      yield* w.archive()

      assert.deepInclude(yield* w.parse, { changesParsed: 0, changesFailed: 0 })
      assert.deepStrictEqual(w.xai.requests, [])
    })
  )
})
