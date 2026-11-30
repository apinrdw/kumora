import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, it } from "vitest"

import { keepRun } from "./failed-runs"

let dir = ""
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "failed-runs-"))
})
afterEach(() => {
  rmSync(dir, { recursive: true })
})

it("keeps the newest five failed runs, each with its files", () => {
  const results = join(dir, "test-results")
  mkdirSync(join(results, "a-test"), { recursive: true })
  writeFileSync(join(results, "a-test/trace.zip"), "")
  const runs = [1, 2, 3, 4, 5, 6, 7].map((minute) =>
    keepRun(
      results,
      join(dir, "kept"),
      new Date(Date.UTC(2026, 0, 1, 0, minute))
    )
  )
  expect(readdirSync(join(dir, "kept"))).toHaveLength(5)
  expect(runs.map((run) => existsSync(join(run, "a-test/trace.zip")))).toEqual([
    false,
    false,
    true,
    true,
    true,
    true,
    true,
  ])
})
