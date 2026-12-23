// The ownership-change parse run's test world: a fake IDX whose disclosures
// list ownership changes, stored by a real disclosure run, read by real parse
// runs through a fake xAI (fake-xai.ts) into a memory HoldingsDb. The files
// themselves are stand-ins: the fake xAI answers by a file's name, with the
// reply the probe recorded for the real filing.
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"

import { RunId } from "@/server/archive/run"
import { CATEGORY_RULES } from "@/server/disclosures/disclosure-category"
import { ownershipChangeRun } from "@/server/ownership-changes/parse-run"
import { xaiWith } from "@/server/ownership-changes/xai"

import { localSteps } from "../archive/local-steps.ts"
import { publish, type Published } from "../disclosures/fake-idx.ts"
import { world as disclosureWorld } from "../disclosures/world.ts"
import { memoryHoldingsDb } from "../holdings/memory-holdings-db.ts"
import { fakeXai } from "./fake-xai.ts"

const TITLE =
  "Laporan Kepemilikan atau Setiap Perubahan Kepemilikan Saham Perusahaan Terbuka"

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

// `key: false` is a stage without XAI_API_KEY.
export const changesWorld = ({ key = true } = {}) => {
  const { idx, bucket, db, run: archive } = disclosureWorld()
  const holdings = memoryHoldingsDb()
  const xai = fakeXai()
  let runs = 0
  const steps = localSteps(
    Layer.mergeAll(
      bucket.layer,
      db.layer,
      holdings.layer,
      key ? xai.layer : xaiWith(undefined)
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
  return {
    idx,
    bucket,
    db,
    holdings,
    xai,
    archive,
    parse: parseAt(PARSED_AT.toISOString()),
    parseAt,
    // Lists `published` at IDX, in both languages.
    publish: (published: Published) => publish(idx, published),
    // As IDX lists an AKSes form: its one file an attachment, not the main.
    publishAkses: (published: Published) => {
      publish(idx, published)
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
    reads: () =>
      rowsOf(
        "SELECT stock_code, outcome, message, parser_version, cost_ticks " +
          "FROM ownership_change_read ORDER BY disclosure_key"
      ),
    spend: () =>
      db.database
        .prepare(
          "SELECT day, path, parser_version, cost_ticks FROM xai_spend " +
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
