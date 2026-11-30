// The selection functions are tested on a small config of their own
// (projects.test.ts); this holds the real config to what each run selects.
import { afterEach, describe, expect, it, vi } from "vitest"

import { isSetup, PROJECTS_SWITCH } from "./projects"
import { SWITCH } from "./video"

const projectsUnder = async (switches: Record<string, string>) => {
  vi.resetModules()
  for (const name of [PROJECTS_SWITCH, SWITCH])
    vi.stubEnv(name, switches[name] ?? "")
  const { default: config } = await import("../playwright.config")
  return config.projects ?? []
}

const namesUnder = async (switches: Record<string, string>) =>
  (await projectsUnder(switches)).map(({ name }) => name)

const FULL = await projectsUnder({})
const PARTS = FULL.map(({ name = "" }) => name).filter((name) => !isSetup(name))

afterEach(() => {
  vi.unstubAllEnvs()
})

// What the projects that read seeded data need beside `setup`.
const SEEDS: Readonly<Record<string, ReadonlyArray<string>>> = {
  "holder-moves": ["holdings-setup"],
  "holder-map": ["holdings-setup"],
}

describe("the Playwright config", () => {
  it.each(PARTS)(`runs %s alone after only what it reads`, async (name) => {
    expect(await namesUnder({ [PROJECTS_SWITCH]: name })).toEqual([
      "setup",
      ...(SEEDS[name] ?? []),
      name,
    ])
  })

  it("seeds nothing for an evidence run of a timed spec", async () => {
    expect(await namesUnder({ [SWITCH]: "relay-load.spec.ts" })).toEqual([
      "setup",
      "relay-load",
    ])
  })

  it.each([
    ["relay-load", ["repaint-bench"]],
    ["repaint-bench", []],
  ])(
    "waits on every other spec project before the timed %s",
    (timed, after) => {
      const { dependencies = [] } =
        FULL.find(({ name }) => name === timed) ?? {}
      expect([...dependencies].sort()).toEqual(
        ["setup", ...PARTS]
          .filter((name) => name !== timed && !after.includes(name))
          .sort()
      )
    }
  )
})
