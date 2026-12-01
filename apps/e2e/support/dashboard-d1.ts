// Runs SQL on one of the Test stage's D1s inside the dashboard's own workerd.
// Each workerd `alchemy dev` starts listens on a debug port and records its
// address in Alchemy's dev registry (repos/alchemy,
// cloudflare-runtime/src/core/registry); over it another workerd, here a
// one-shot `workerd test`, calls the dashboard's `d1` service, which its D1
// bindings call too.
// Decision: e2e seeds write local D1s through the dashboard's own workerd
// (apps/e2e/docs/adr/0004-seeds-write-local-d1s-through-the-dashboard-s-workerd.md)
import { TEST, stageTarget } from "@workspace/deploy"
import * as Effect from "effect/Effect"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

export interface Statement {
  readonly sql: string
  readonly params: ReadonlyArray<string | number | null>
}

/**
 * This checkout's XDG_STATE_HOME for the dev servers (playwright.config.ts),
 * which holds Alchemy's dev registry. The default one is the machine's, keyed
 * by Worker name alone, so two checkouts' runs overwrite each other's entry.
 */
export const DEV_STATE_HOME = fileURLToPath(
  new URL("../../dashboard/.alchemy/e2e-state", import.meta.url)
)

const { workerName } = Effect.runSync(stageTarget("dashboard", TEST))

// Read on each write: a replaced workerd has another port.
function debugPortAddress() {
  const entry = JSON.parse(
    readFileSync(
      join(DEV_STATE_HOME, "alchemy/registry", `${workerName}.json`),
      "utf8"
    )
  ) as { debugPortAddress: string }
  return entry.debugPortAddress
}

const dashboardRequire = createRequire(
  new URL("../../dashboard/package.json", import.meta.url)
)

const CONFIG = `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "seed", worker = (
  compatibilityDate = "2026-01-01",
  modules = [(name = "seed.js", esModule = embed "seed.js")],
  bindings = [
    (name = "DEBUG_PORT", workerdDebugPort = void),
    (name = "WRITE", json = embed "write.json"),
  ],
))]);
`

// The D1 HTTP protocol's batch, one transaction. A failure answers an object
// with the error, a success an array.
const SEED = `export default {
  async test(_controller, { DEBUG_PORT, WRITE: { address, databaseId, statements } }) {
    const response = await DEBUG_PORT.connect(address)
      .getEntrypoint("d1", undefined, { databaseId })
      .fetch("http://d1/query", { method: "POST", body: JSON.stringify(statements) })
    const body = await response.text()
    if (!response.ok || !Array.isArray(JSON.parse(body))) throw new Error(body)
  },
}
`

/** Runs `statements` on the local D1 `databaseId`, in one transaction. */
export function runInDashboard(
  databaseId: string,
  statements: ReadonlyArray<Statement>
) {
  const { default: workerd } = dashboardRequire("workerd") as {
    default: string
  }
  const folder = mkdtempSync(join(tmpdir(), "kumora-e2e-seed-"))
  try {
    const write = { address: debugPortAddress(), databaseId, statements }
    writeFileSync(join(folder, "config.capnp"), CONFIG)
    writeFileSync(join(folder, "seed.js"), SEED)
    writeFileSync(join(folder, "write.json"), JSON.stringify(write))
    // Its error, thrown with the command's stderr, says what D1 answered.
    execFileSync(
      workerd,
      ["test", "--experimental", join(folder, "config.capnp")],
      { stdio: "pipe" }
    )
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}
