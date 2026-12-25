// The ownership-change parse run's test world: a fake IDX whose disclosures
// list ownership changes, stored by a real disclosure run, read by real parse
// runs, by rules or through a fake Workers AI (fake-workers-ai.ts), into a
// memory HoldingsDb. A file `<name>.pdf` is a PDF of fixtures/<name>.txt,
// real attachments' text trimmed (attachment-pdf.ts), and a scan where there is no
// such fixture.
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"

import { RunId } from "@/server/archive/run"
import { HoldingsDb, HoldingsDbError } from "@/server/holdings/db"
import { CATEGORY_RULES } from "@/server/disclosures/disclosure-category"
import { ownershipChangeRun } from "@/server/ownership-changes/parse-run"
import { workersAiWith } from "@/server/ownership-changes/workers-ai"

import { localSteps } from "../archive/local-steps.ts"
import { pathOf, publish, type Published } from "../disclosures/fake-idx.ts"
import { world as disclosureWorld } from "../disclosures/world.ts"
import { memoryHoldingsDb } from "../holdings/memory-holdings-db.ts"
import { fakeWorkersAi } from "./fake-workers-ai.ts"
import { fixtureText, scanPdf, textPdf } from "./attachment-pdf.ts"

const FIXTURES = new Set(
  Object.keys(import.meta.glob("./fixtures/*.txt")).map((path) =>
    path.slice("./fixtures/".length, -".txt".length)
  )
)

const TITLE =
  "Laporan Kepemilikan atau Setiap Perubahan Kepemilikan Saham Perusahaan Terbuka"

// The letters tests answer as if they held BBKP's figures, which are then
// drawn above their text: an answer's figures must be in it.
const ANSWERED_AS_BBKP = new Set(["asha", "hmsp"])
const BBKP_FIGURES = "Jumlah saham: 1.000.000"

const served = (fixture: string) =>
  ANSWERED_AS_BBKP.has(fixture)
    ? `${BBKP_FIGURES}\n${fixtureText(fixture)}`
    : fixtureText(fixture)

// An ownership change published on 24 November 2026, its file `<stock>.pdf`.
export const changeOf = (
  stock: string,
  changes: Partial<Published> = {}
): Published => ({
  stamp: "20261124101500",
  number: `LK/${stock}`,
  files: [`${stock.toLowerCase()}.pdf`],
  title: TITLE,
  stock,
  ...changes,
})

// 1 December 2026, 21:00 WIB, when a parse cron fires.
const PARSED_AT = new Date("2026-12-01T14:00:00Z")

// `ai: false` is a stage without the AI binding.
export const changesWorld = ({ ai: bound = true } = {}) => {
  const { idx, bucket, db, run: archive } = disclosureWorld()
  const holdings = memoryHoldingsDb()
  const ai = fakeWorkersAi()
  let runs = 0
  // HoldingsDb writes still to refuse, as a store that can't be reached.
  let storeOutage = 0
  const holdingsLayer = Layer.succeed(
    HoldingsDb,
    HoldingsDb.of({
      batch: (statements) =>
        Effect.suspend(() => {
          if (
            storeOutage > 0 &&
            statements.some(({ sql }) => !sql.startsWith("SELECT"))
          ) {
            storeOutage--
            return Effect.fail(
              new HoldingsDbError({ cause: new Error("D1_ERROR: unreachable") })
            )
          }
          return holdings.batch(statements).pipe(
            Effect.map(({ rows }) => rows),
            Effect.mapError((cause) => new HoldingsDbError({ cause }))
          )
        }),
    })
  )
  const steps = localSteps(
    Layer.mergeAll(
      bucket.layer,
      db.layer,
      holdingsLayer,
      bound ? ai.layer : workersAiWith(undefined)
    )
  )
  const rowsOf = (sql: string, ...params: ReadonlyArray<string>) =>
    holdings.database.prepare(sql).all(...params) as ReadonlyArray<
      Record<string, unknown>
    >
  // A run started at the ISO instant `at`, which it runs through.
  const parseAt = (at: string) => {
    const startedAt = new Date(at)
    return TestClock.setTime(startedAt.getTime()).pipe(
      Effect.andThen(
        Effect.suspend(() =>
          ownershipChangeRun(steps, {
            id: RunId.make(`admin-${startedAt.getTime() + runs++}`),
            trigger: "admin",
            startedAt,
          })
        )
      )
    )
  }
  // Serves the file `name` as a PDF of `text`.
  const file = (name: string, text: string) =>
    idx.files.set(pathOf(name), { body: textPdf(text) })
  // Serves each of `published`'s files as its fixture's PDF, or a scan.
  const serve = ({ files }: Published) => {
    for (const name of files) {
      const fixture = name.slice(0, -".pdf".length)
      idx.files.set(pathOf(name), {
        body: FIXTURES.has(fixture) ? textPdf(served(fixture)) : scanPdf(),
      })
    }
  }
  return {
    idx,
    bucket,
    db,
    holdings,
    ai,
    file,
    archive,
    parse: parseAt(PARSED_AT.toISOString()),
    // Refuses HoldingsDb's next `writes` writes.
    storeDown: (writes: number) => {
      storeOutage = writes
    },
    parseAt,
    // Lists `published` at IDX, in both languages.
    publish: (published: Published) => {
      publish(idx, published)
      serve(published)
    },
    // As IDX lists an AKSes form: its one file an attachment, not the main.
    publishAkses: (published: Published) => {
      publish(idx, published)
      serve(published)
      for (const language of ["id", "en"] as const) {
        const reply = idx.versions[language].at(-1)
        if (reply !== undefined)
          idx.versions[language][idx.versions[language].length - 1] = {
            ...reply,
            attachments: reply.attachments.map((attachment) => ({
              ...attachment,
              IsAttachment: true,
            })),
          }
      }
    },
    changes: () =>
      rowsOf(
        "SELECT stock_code, day, published_at, path, adds_up, " +
          "parser_version FROM ownership_change ORDER BY stock_code"
      ),
    holders: (stock: string) =>
      rowsOf(
        "SELECT h.number, holder, holder_key, director_or_commissioner, " +
          "shares_before, shares_after, percent_before, percent_after, " +
          "h.adds_up FROM ownership_change AS c " +
          "JOIN ownership_change_holder AS h " +
          "ON h.disclosure_key = c.disclosure_key WHERE stock_code = ? " +
          "ORDER BY h.number",
        stock
      ),
    transactions: (stock: string) =>
      rowsOf(
        "SELECT holder_number, t.number, kind, ownership, shares, price, " +
          "date, purpose FROM ownership_change AS c " +
          "JOIN ownership_change_transaction AS t " +
          "ON t.disclosure_key = c.disclosure_key WHERE stock_code = ? " +
          "ORDER BY holder_number, t.number",
        stock
      ),
    // Rows of each table of what is read, a change's or not.
    stored: () =>
      Object.fromEntries(
        [
          "ownership_change",
          "ownership_change_holder",
          "ownership_change_transaction",
        ].map((table) => [table, rowsOf(`SELECT 1 FROM ${table}`).length])
      ),
    reads: () =>
      rowsOf(
        "SELECT stock_code, outcome, message, parser_version, cost_ticks " +
          "FROM ownership_change_read ORDER BY disclosure_key"
      ),
    spend: () =>
      db.database
        .prepare(
          "SELECT day, path, parser_version, cost_ticks FROM ai_spend " +
            "ORDER BY rowid"
        )
        .all() as ReadonlyArray<Record<string, unknown>>,
    // As if every category were decided under older rules than the current.
    olderRules: () =>
      db.database
        .prepare(
          "UPDATE disclosure_version SET category_rules = ? " +
            "WHERE language = 'id'"
        )
        .run(CATEGORY_RULES - 1),
  }
}
