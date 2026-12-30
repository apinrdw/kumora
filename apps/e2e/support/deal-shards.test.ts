// Playwright itself lists what each shard would run, so these hold the config,
// the reporter and Playwright's own sharding together.
import { execFile } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { promisify } from "node:util"
import { describe, expect, it } from "vitest"

import { PROJECTS_SWITCH } from "./projects"
import { SWITCH, TRADING_DAY_SPECS } from "./video"

const E2E = resolve(import.meta.dirname, "..")

// How many shards CI splits a project into.
const shardsOf = (project: string) => {
  const workflow = readFileSync(
    join(E2E, "../../.github/workflows/e2e.yml"),
    "utf8"
  )
  const row = new RegExp(`projects: ${project}, index: 1, total: (\\d+)`)
  return Number(row.exec(workflow)?.[1])
}

// The project's tests a run would run, in order.
const listed = async (project: string, shard?: string) => {
  const { stdout } = await promisify(execFile)(
    join(E2E, "node_modules/.bin/playwright"),
    ["test", "--list", ...(shard === undefined ? [] : [`--shard=${shard}`])],
    {
      cwd: E2E,
      env: { ...process.env, [PROJECTS_SWITCH]: project, [SWITCH]: "" },
    }
  )
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith(`[${project}] `))
}

// Every test of the project, and each CI shard's. One Playwright at a time:
// each takes a core or more.
const dealt = async (project: string) => {
  const total = shardsOf(project)
  const all = await listed(project)
  const shards: Array<ReadonlyArray<string>> = []
  for (let index = 1; index <= total; index++)
    shards.push(await listed(project, `${index}/${total}`))
  return { all, shards }
}

// Each listing takes 1 to 2 s, and CI's cores are slower.
const LISTINGS = { timeout: 120_000 }

describe("CI's shards of the e2e suite", () => {
  it(
    "hold every trading-day test once, neighbours apart, in file order",
    LISTINGS,
    async () => {
      const { all, shards } = await dealt("trading-day")
      expect(all.length).toBeGreaterThan(100)
      expect(shards.flat().sort()).toEqual([...all].sort())

      const shardOf = new Map(
        shards.flatMap((tests, shard) => tests.map((test) => [test, shard]))
      )
      expect(
        all.filter(
          (test, at) => at > 0 && shardOf.get(test) === shardOf.get(all[at - 1])
        )
      ).toEqual([])

      const sizes = shards.map((tests) => tests.length)
      expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1)
      for (const tests of shards)
        expect(tests).toEqual(all.filter((test) => tests.includes(test)))
    }
  )

  it(
    "split any other project as Playwright does, in runs of neighbours",
    LISTINGS,
    async () => {
      const { all, shards } = await dealt("broker-inventory")
      expect(shards.length).toBeGreaterThan(1)
      expect(shards.flat()).toEqual(all)
    }
  )

  // The deal goes test by test, so tests tied together would be split.
  // Decision: tests, not files, run in parallel; a sequence is one group or has one worker
  // (apps/e2e/docs/adr/0002-tests-not-files-are-the-unit-of-parallelism.md)
  it("find no trading-day tests tied together", () => {
    const tied =
      /\.serial\b|mode: ["'](serial|default)["']|\b(before|after)All\(/
    expect(
      readdirSync(join(E2E, "tests")).filter(
        (file) =>
          TRADING_DAY_SPECS.test(file) &&
          tied.test(readFileSync(join(E2E, "tests", file), "utf8"))
      )
    ).toEqual([])
  })
})
