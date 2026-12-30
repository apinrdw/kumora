// Where `alchemy dev` keeps the Test stage's local D1 databases, for the
// reset before a run (reset-test-stage.ts) and the specs that seed one.
import { TEST, stackName } from "@workspace/deploy"
import * as Effect from "effect/Effect"
import { createHash, createHmac } from "node:crypto"
import { readFileSync } from "node:fs"

import { runInDashboard, type Statement } from "./dashboard-d1.ts"

export const ALCHEMY = new URL("../../dashboard/.alchemy/", import.meta.url)
export const STATE = new URL(
  `state/${Effect.runSync(stackName("dashboard"))}/${TEST}/`,
  ALCHEMY
)

// A database's id, from the Test stage's state. The file is named by the D1
// resource's id in apps/dashboard/alchemy.run.ts.
export function databaseId(resource: string): string | undefined {
  try {
    const state = JSON.parse(
      readFileSync(new URL(`${resource}.json`, STATE), "utf8")
    ) as { attr?: { databaseId?: unknown } }
    const id = state.attr?.databaseId
    return typeof id === "string" ? id : undefined
  } catch {
    return undefined
  }
}

// Alchemy keeps each local D1 in a Durable Object named by the database id,
// so its file is workerd's idFromName: an HMAC-SHA256 keyed by the hash of
// the namespace's unique key (@alchemy.run/cloudflare-runtime,
// src/core/bindings/d1/D1.ts and D1.worker.ts).
export function databaseFile(id: string) {
  const key = createHash("sha256")
    .update("cloudflare-runtime-D1DatabaseObject")
    .digest()
  const head = createHmac("sha256", key).update(id).digest().subarray(0, 16)
  const tail = createHmac("sha256", key).update(head).digest().subarray(0, 16)
  const name = Buffer.concat([head, tail]).toString("hex")
  return new URL(
    `local/d1/cloudflare-runtime-D1DatabaseObject/${name}.sqlite`,
    ALCHEMY
  )
}

/** What a seed writes through: its statements' parameters, as D1 binds them. */
export interface SeedDatabase {
  readonly prepare: (sql: string) => SeedStatement
}

export interface SeedStatement {
  readonly run: (...params: ReadonlyArray<string | number | null>) => void
}

// Runs the statements `fill` prepares and runs on the Test stage's D1
// `resource`, in one transaction.
// Decision: e2e seeds write local D1s through the dashboard's own workerd
// (apps/e2e/docs/adr/0004-seeds-write-local-d1s-through-the-dashboard-s-workerd.md)
export function writeTo(resource: string, fill: (db: SeedDatabase) => void) {
  const id = databaseId(resource)
  if (id === undefined) throw new Error(`The Test stage has no ${resource} yet`)
  const statements: Array<Statement> = []
  fill({
    prepare: (sql) => ({
      run: (...params) => {
        statements.push({ sql, params })
      },
    }),
  })
  if (statements.length > 0) runInDashboard(id, statements)
}

// Empties `tables` of the Test stage's D1 `resource`, then runs `fill`, in
// one transaction.
export function replaceTables(
  resource: string,
  tables: ReadonlyArray<string>,
  fill: (db: SeedDatabase) => void
) {
  writeTo(resource, (db) => {
    for (const table of tables) db.prepare(`DELETE FROM ${table}`).run()
    fill(db)
  })
}
