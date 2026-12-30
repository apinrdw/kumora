// Playwright itself lists what each shard would run, so these hold the config,
// the reporter and Playwright's own sharding together.
import { execFile } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { promisify } from "node:util"
import { describe, expect, it } from "vitest"

import DealShards from "./deal-shards"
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

// What the reporter leaves of a run of `projects`, three tests each, on shard
// `shard`, and whether it took the sharding over from Playwright.
type Deal = Parameters<DealShards["preprocess"]>[0]
const dealtHere = async (
  projects: Readonly<Record<string, ReadonlyArray<string>>>,
  shard: { current: number; total: number } | null
) => {
  const left = new Set<unknown>()
  let taken = false
  const suites = Object.entries(projects).map(([name, dependencies]) => {
    const tests = [1, 2, 3].map((n) => `${name} ${n}`)
    for (const test of tests) left.add(test)
    return { project: () => ({ name, dependencies }), allTests: () => tests }
  })
  await new DealShards().preprocess({
    config: { shard },
    suite: { suites },
    testRun: {
      exclude: (test: unknown) => left.delete(test),
      skipSharding: () => {
        taken = true
      },
    },
  } as unknown as Deal)
  return { left: [...left], taken }
}

describe("a run's deal", () => {
  const alone = { setup: [], "trading-day": ["setup"] }

  it("keeps setup whole and every nth trading-day test", async () => {
    expect(await dealtHere(alone, { current: 1, total: 2 })).toEqual({
      left: ["setup 1", "setup 2", "setup 3", "trading-day 1", "trading-day 3"],
      taken: true,
    })
  })

  it.each([
    ["has no shard", alone, null],
    [
      "runs another project beside trading-day",
      { ...alone, chromium: ["setup"] },
      { current: 1, total: 2 },
    ],
    [
      "runs trading-day only because another project waits on it",
      { ...alone, "cold-day": ["setup", "trading-day"] },
      { current: 1, total: 2 },
    ],
  ])("is Playwright's when it %s", async (_, projects, shard) => {
    const { left, taken } = await dealtHere(projects, shard)
    expect(taken).toBe(false)
    expect(left).toHaveLength(3 * Object.keys(projects).length)
  })
})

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
