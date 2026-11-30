import type {
  FullConfig,
  FullResult,
  Reporter,
} from "@playwright/test/reporter"
import { cpSync, existsSync, readdirSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"

const FOLDER = resolve(import.meta.dirname, "../failed-runs")

const KEPT = 5

/**
 * Copies a run's results into a folder of its own under `folder`, drops all
 * but the newest few there, and returns the copy's path.
 */
export function keepRun(results: string, folder: string, at: Date) {
  const kept = join(folder, at.toISOString().replaceAll(":", "-"))
  cpSync(results, kept, { recursive: true })
  for (const old of readdirSync(folder).sort().slice(0, -KEPT))
    rmSync(join(folder, old), { recursive: true })
  return kept
}

/**
 * Keeps a failed local run's results. Playwright empties test-results at the
 * start of each run, so a flake's evidence was gone with the rerun. CI uploads its
 * own (.github/workflows/e2e.yml).
 */
export default class FailedRuns implements Reporter {
  private results: string | undefined

  onBegin(config: FullConfig) {
    this.results = config.projects[0]?.outputDir
  }

  onEnd({ status }: FullResult) {
    if (process.env.CI || (status !== "failed" && status !== "timedout")) return
    if (this.results === undefined || !existsSync(this.results)) return
    console.error(
      `e2e: kept this failed run's results in ${keepRun(this.results, FOLDER, new Date())}`
    )
  }

  printsToStdio() {
    return false
  }
}
