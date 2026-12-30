// The selection functions are tested on a small config of their own
// (projects.test.ts); this holds the real config to what each run selects.
import { afterEach, describe, expect, it, vi } from "vitest"

import { isSetup, PROJECTS_SWITCH } from "./projects"
import { selects } from "./selects"
import { BROKER_INVENTORY, SWITCH, TITLE_SWITCH } from "./video"

const projectsUnder = async (switches: Record<string, string>) => {
  vi.resetModules()
  for (const name of [PROJECTS_SWITCH, SWITCH, TITLE_SWITCH])
    vi.stubEnv(name, switches[name] ?? "")
  const { default: config } = await import("../playwright.config")
  return config.projects ?? []
}

const namesUnder = async (switches: Record<string, string>) =>
  (await projectsUnder(switches)).map(({ name }) => name)

const FULL = await projectsUnder({})
const PARTS = FULL.map(({ name = "" }) => name).filter((name) => !isSetup(name))

const reportersUnder = async (jsonFile: string) => {
  vi.resetModules()
  vi.stubEnv("PLAYWRIGHT_JSON_OUTPUT_FILE", jsonFile)
  const { default: config } = await import("../playwright.config")
  return [config.reporter ?? []].flat().map(([name]) => name)
}

afterEach(() => {
  vi.unstubAllEnvs()
})

// What the projects that read seeded data need beside `setup`.
const SEEDS: Readonly<Record<string, ReadonlyArray<string>>> = {
  "investor-tides": ["holdings-setup"],
  "investor-harbor": ["holdings-setup"],
}

describe("the Playwright config", () => {
  it.each(PARTS)(`runs %s alone after only what it reads`, async (name) => {
    expect(await namesUnder({ [PROJECTS_SWITCH]: name })).toEqual([
      "setup",
      ...(SEEDS[name] ?? []),
      name,
    ])
  })

  it("adds the JSON reporter to its own only for a run that names its file", async () => {
    const own = [
      "list",
      "./support/source-changes.ts",
      "./support/failed-runs.ts",
      "./support/deal-shards.ts",
    ]
    expect(await reportersUnder("")).toEqual(own)
    expect(await reportersUnder("report.json")).toEqual(
      expect.arrayContaining([...own, "json"])
    )
  })

  // A test in both would run twice, and in neither never.
  it("splits the stocks spec's tests between two projects by one tag, an evidence run's too", async () => {
    const named = (projects: typeof FULL, wanted: string) =>
      projects.find(({ name }) => name === wanted)
    const video = await projectsUnder({ [SWITCH]: "stocks.spec.ts" })
    expect(video.map(({ name }) => name)).toEqual([
      "setup",
      "chromium-video",
      "broker-inventory",
    ])
    for (const [rest, tagged] of [
      [named(FULL, "chromium"), named(FULL, "broker-inventory")],
      [named(video, "chromium-video"), named(video, "broker-inventory")],
    ]) {
      expect(tagged?.grep).toEqual(new RegExp(BROKER_INVENTORY))
      expect(rest?.grepInvert).toEqual(tagged?.grep)
    }
    expect(named(video, "broker-inventory")?.use?.video).toBeDefined()
  })

  it("runs an evidence title's tests alone, in a project another one waits on too", async () => {
    // By the names scripts/e2e-evidence.mts sets.
    const picked = { E2E_VIDEO: "investor-tides.spec.ts,stocks.spec.ts" }
    const titled = await projectsUnder({ ...picked, E2E_TITLE: "reads" })
    const runningIn = (test: string) =>
      titled
        .filter((project) => !isSetup(project.name ?? ""))
        .filter((project) => selects(project, test))
        .map(({ name }) => name)
    expect(runningIn("reads a day")).toEqual([
      "chromium-video",
      "investor-tides",
    ])
    expect(runningIn(`reads a day ${BROKER_INVENTORY}`)).toEqual([
      "broker-inventory",
      "investor-tides",
    ])
    expect(runningIn(`steps back ${BROKER_INVENTORY}`)).toEqual([])
    // Setup runs whole, and the order is that of a run without a title.
    expect(
      titled
        .filter((project) => selects(project, "signs up"))
        .map(({ name }) => name)
    ).toEqual(["setup", "holdings-setup"])
    expect(titled.map(({ dependencies }) => dependencies)).toEqual(
      (await projectsUnder(picked)).map(({ dependencies }) => dependencies)
    )
  })

  // Each splits over CI's shards but shares a store, so on one machine its
  // tests must not run beside each other.
  it.each(["broker-inventory", "trading-day", "investor-harbor"])(
    "runs %s one test at a time",
    (name) => {
      expect(FULL.find((project) => project.name === name)?.workers).toBe(1)
    }
  )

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
