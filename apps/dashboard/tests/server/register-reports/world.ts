// The register-report parse run's test world: a fake IDX whose disclosures
// list the report fixtures, stored by a real disclosure run, and read by real
// parse runs into a memory HoldingsDb.
//
// fixtures/ holds real register reports of 2026, trimmed to their first page
// and their ultimate-beneficial-owner table, with every address replaced by `JALAN
// CONTOH`. A `-browser` one is the form IDX has generated since late November
// 2026; long-browser is a made-up report of 40 rows, printed by the same
// browser.
import { assert } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"

import { RunId } from "@/server/archive/run"
import { CATEGORY_RULES } from "@/server/disclosures/disclosure-category"
import { registerReportRun } from "@/server/register-reports/parse-run"

import { localSteps } from "../archive/local-steps.ts"
import { pathOf, publish, type Published } from "../disclosures/fake-idx.ts"
import { world as disclosureWorld } from "../disclosures/world.ts"
import { memoryHoldingsDb } from "../holdings/memory-holdings-db.ts"

export const ADDRESS = "CONTOH"

export const TITLE = "Laporan Bulanan Registrasi Pemegang Efek"

// Each fixture as a base64 data URL, by path (vitest.config.ts).
const FIXTURES = import.meta.glob<string>("./fixtures/*.pdf", {
  query: "?inline",
  import: "default",
  eager: true,
})

export const fixture = (name: string) => {
  const dataUrl = FIXTURES[`./fixtures/${name}.pdf`]
  assert.isDefined(dataUrl)
  return new Uint8Array(Buffer.from(dataUrl.split(",")[1] ?? "", "base64"))
}

// A report published on 10 November 2026, its main attachment `<stock>.pdf`.
export const reportOf = (
  stock: string,
  changes: Partial<Published> = {}
): Published => ({
  stamp: "20261110101500",
  number: `E009/${stock}`,
  files: [`${stock.toLowerCase()}.pdf`],
  title: TITLE,
  stock,
  ...changes,
})

// 1 December 2026, 21:00 WIB, when a parse cron fires.
const PARSED_AT = new Date("2026-12-01T14:00:00Z")

// Parsed into `holdings`, such as a world's that holds other reports.
export const reportsWorld = (holdings = memoryHoldingsDb()) => {
  const { idx, bucket, db, run: archive } = disclosureWorld()
  let runs = 0
  // Each step a parse run was given, in order.
  const stepNames: Array<string> = []
  const inProcess = localSteps(
    Layer.mergeAll(bucket.layer, db.layer, holdings.layer)
  )
  const recorded: typeof inProcess = {
    do: (name, effect) => {
      stepNames.push(name)
      return inProcess.do(name, effect)
    },
  }
  const parse = TestClock.setTime(PARSED_AT.getTime()).pipe(
    Effect.andThen(
      Effect.suspend(() =>
        registerReportRun(recorded, {
          id: RunId.make(`admin-${PARSED_AT.getTime() + runs++}`),
          trigger: "admin",
          startedAt: PARSED_AT,
        })
      )
    )
  )
  const rowsOf = (sql: string, ...params: ReadonlyArray<string>) =>
    holdings.database.prepare(sql).all(...params) as ReadonlyArray<
      Record<string, unknown>
    >
  return {
    idx,
    bucket,
    db,
    holdings,
    // Lists `published` at IDX with `file` as its main attachment.
    publish: (published: Published, file: string | Uint8Array<ArrayBuffer>) => {
      publish(idx, published)
      idx.files.set(pathOf(published.files[0] ?? ""), { body: file })
    },
    archive,
    // The key of the file the attachment `<name>` holds: the blob its
    // pointer names.
    fileKey: (name: string) => {
      const pointer = [...bucket.objects].find(([key]) =>
        key.endsWith(`/${name}`)
      )
      assert.isDefined(pointer, name)
      const sha256 = pointer[1].customMetadata["sha256"]
      assert.isDefined(sha256, name)
      return `blobs/${sha256}`
    },
    parse,
    stepNames,
    // What is stored, for a reader of it.
    reports: () =>
      rowsOf(
        "SELECT stock_code, period, day, published_at, path, parser_version " +
          "FROM register_report ORDER BY stock_code, published_at"
      ),
    owners: (stock: string) =>
      rowsOf(
        "SELECT o.number, name, holder_key, direct, route, percentage, " +
          "percentage_thousandths, one_person FROM register_report AS r " +
          "JOIN register_report_owner AS o " +
          "ON o.disclosure_key = r.disclosure_key WHERE stock_code = ? " +
          "ORDER BY published_at, number",
        stock
      ),
    reads: () =>
      rowsOf(
        "SELECT stock_code, outcome, period, message " +
          "FROM register_report_read ORDER BY disclosure_key"
      ),
    // The category the disclosure index holds for `disclosure`.
    category: (disclosure: string) =>
      (
        db.database
          .prepare(
            "SELECT category FROM disclosure_version " +
              "WHERE disclosure_key = ? AND language = 'id'"
          )
          .get(disclosure) as { readonly category: string } | undefined
      )?.category,
    // As if every category were decided under older rules than the current.
    olderRules: () =>
      db.database
        .prepare(
          "UPDATE disclosure_version SET category_rules = ? " +
            "WHERE language = 'id'"
        )
        .run(CATEGORY_RULES - 1),
    // As if an earlier parser version had read everything.
    bumpParser: () => {
      holdings.database.exec(
        "UPDATE register_report SET parser_version = 0; " +
          "UPDATE register_report_read SET parser_version = 0"
      )
    },
    // Every value both databases hold, as one text.
    everythingStored: () =>
      [holdings.database, db.database]
        .flatMap((database) =>
          (
            database
              .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
              .all() as unknown as ReadonlyArray<{ readonly name: string }>
          ).map(({ name }) =>
            JSON.stringify(database.prepare(`SELECT * FROM ${name}`).all())
          )
        )
        .join("\n"),
  }
}
