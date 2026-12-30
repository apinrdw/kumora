import { describe, expect, it } from "vitest"

import { onlyFiles, onlyProjects, onlyTitled } from "./projects"

// The config's shape in small: setup, a chromium project that ignores
// what other projects run, and projects that wait on it.
const PROJECTS = [
  { name: "setup", testMatch: /accounts\.setup\.ts$/ },
  {
    name: "chromium",
    dependencies: ["setup"],
    testIgnore: [/market-ocean[\w-]*\.spec\.ts$/, /cold-day\.spec\.ts$/],
  },
  {
    name: "trading-day",
    dependencies: ["setup"],
    testMatch: /market-ocean[\w-]*\.spec\.ts$/,
    workers: 1,
  },
  {
    name: "cold-day",
    dependencies: ["setup", "chromium", "trading-day"],
    testMatch: /cold-day\.spec\.ts$/,
  },
  {
    name: "relay-load",
    dependencies: ["setup", "chromium", "trading-day", "cold-day"],
    testMatch: /relay-load\.spec\.ts$/,
    workers: 1,
  },
]

// Two projects that read what a setup project of their own seeds.
const SEEDED = [
  PROJECTS[0]!,
  {
    name: "chromium",
    dependencies: ["setup"],
    testIgnore: [/cold-day\.spec\.ts$/, /investor-\w+\.spec\.ts$/],
  },
  ...PROJECTS.slice(2),
  {
    name: "holdings-setup",
    dependencies: ["setup", "chromium"],
    testMatch: /holdings\.setup\.ts$/,
  },
  {
    name: "investor-tides",
    dependencies: ["setup", "chromium", "holdings-setup"],
    testMatch: /investor-tides\.spec\.ts$/,
  },
  {
    name: "investor-harbor",
    dependencies: ["setup", "chromium", "holdings-setup"],
    testMatch: /investor-harbor\.spec\.ts$/,
  },
]
const HOLDINGS_SETUP = SEEDED[5]!
const INVESTOR_HARBOR = SEEDED[7]!

const names = (projects: ReadonlyArray<{ name: string }>) =>
  projects.map(({ name }) => name)

describe("onlyProjects", () => {
  it("keeps setup and the named projects, waiting only on each other", () => {
    expect(onlyProjects(PROJECTS, ["cold-day"])).toEqual([
      PROJECTS[0],
      { ...PROJECTS[3], dependencies: ["setup"] },
    ])
  })

  it("keeps the order between two named projects", () => {
    const kept = onlyProjects(PROJECTS, ["relay-load", "cold-day"])
    expect(names(kept)).toEqual(["setup", "cold-day", "relay-load"])
    expect(kept.at(-1)?.dependencies).toEqual(["setup", "cold-day"])
  })

  it("keeps the setup project a named project waits on, waiting on setup alone", () => {
    expect(onlyProjects(SEEDED, ["investor-harbor"])).toEqual([
      PROJECTS[0],
      { ...HOLDINGS_SETUP, dependencies: ["setup"] },
      { ...INVESTOR_HARBOR, dependencies: ["setup", "holdings-setup"] },
    ])
  })

  it("leaves out a setup project no named project waits on", () => {
    expect(names(onlyProjects(SEEDED, ["cold-day"]))).toEqual([
      "setup",
      "cold-day",
    ])
  })

  it("refuses a project the config does not have", () => {
    expect(() => onlyProjects(PROJECTS, ["chromium", "firefox"])).toThrow(
      /firefox/
    )
  })
})

describe("onlyFiles", () => {
  it("runs a picked chromium spec alone after setup", () => {
    expect(onlyFiles(PROJECTS, ["account.spec.ts"])).toEqual([
      PROJECTS[0],
      { ...PROJECTS[1], testMatch: ["account.spec.ts"] },
    ])
  })

  it("narrows a project to its picked specs and drops the projects it waited on", () => {
    expect(
      onlyFiles(PROJECTS, [
        "market-ocean-watchlist.spec.ts",
        "cold-day.spec.ts",
      ])
    ).toEqual([
      PROJECTS[0],
      { ...PROJECTS[2], testMatch: ["market-ocean-watchlist.spec.ts"] },
      {
        ...PROJECTS[3],
        dependencies: ["setup", "trading-day"],
        testMatch: ["cold-day.spec.ts"],
      },
    ])
  })

  it("puts a picked spec in the project that runs it, not one that ignores it", () => {
    expect(names(onlyFiles(PROJECTS, ["cold-day.spec.ts"]))).toEqual([
      "setup",
      "cold-day",
    ])
  })

  it("keeps the setup project a picked spec's project waits on, whole", () => {
    expect(onlyFiles(SEEDED, ["investor-harbor.spec.ts"])).toEqual([
      PROJECTS[0],
      { ...HOLDINGS_SETUP, dependencies: ["setup"] },
      {
        ...INVESTOR_HARBOR,
        dependencies: ["setup", "holdings-setup"],
        testMatch: ["investor-harbor.spec.ts"],
      },
    ])
  })
})

describe("onlyTitled", () => {
  const TAG = /@tagged/
  const SETUP = { name: "setup", dependencies: [] }
  // One split by a tag, and one that waits on the first.
  const SPLIT = [
    SETUP,
    { name: "chromium", dependencies: ["setup"], grepInvert: TAG },
    { name: "tagged", dependencies: ["setup"], grep: TAG },
    { name: "tides", dependencies: ["setup", "chromium"] },
  ]

  // The projects beside setup that run a test, by Playwright's own rule: their
  // patterns are matched against the project's name, the test's file, its
  // titles and its tags, joined by spaces.
  const runningIn = (title: string, test: string) =>
    onlyTitled(SPLIT, title)
      .filter((project) => project !== SETUP)
      .map((project) => ({ grep: /.*/, grepInvert: [], ...project }))
      .filter(({ name, grep, grepInvert }) => {
        const text = `${name} ${test}`
        return (
          grep.test(text) &&
          ![grepInvert].flat().some((pattern) => pattern.test(text))
        )
      })
      .map(({ name }) => name)

  it("keeps a title's tests alone, in a project another one waits on too", () => {
    expect(runningIn("reads a day", "a.spec.ts reads a day")).toEqual([
      "chromium",
      "tides",
    ])
    expect(runningIn("reads a day", "a.spec.ts renames")).toEqual([])
  })

  it("keeps a project's own tag filter beside the title", () => {
    const tagged = "a.spec.ts steps back @tagged"
    expect(runningIn("steps", tagged)).toEqual(["tagged", "tides"])
    expect(runningIn("renames", tagged)).toEqual([])
  })

  it("leaves setup, and what each project waits on, as they were", () => {
    const titled = onlyTitled(SPLIT, "reads a day")
    expect(titled[0]).toBe(SETUP)
    expect(titled.map(({ dependencies }) => dependencies)).toEqual(
      SPLIT.map(({ dependencies }) => dependencies)
    )
  })

  it.each([
    ["whatever its case", "READS A day", ["chromium", "tides"]],
    ["as a pattern", "reads .+ day", ["chromium", "tides"]],
    ["as one of two", "renames|reads a", ["chromium", "tides"]],
    ["against the file's name", "a\\.spec", ["chromium", "tides"]],
    ["against the project's name", "^tides", ["tides"]],
    ["between slashes", "/reads a day/", ["chromium", "tides"]],
    ["between slashes, by its own flags", "/READS a day/", []],
  ])("reads a title %s, as -g does", (_, title, projects) => {
    expect(runningIn(title, "a.spec.ts reads a day")).toEqual(projects)
  })

  it("refuses a title that is no pattern", () => {
    expect(() => onlyTitled(SPLIT, "a)|(b")).toThrow(SyntaxError)
  })
})
