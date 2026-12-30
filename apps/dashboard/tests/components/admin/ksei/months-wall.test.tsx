// @vitest-environment happy-dom
import { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import {
  KseiArchiveHolds,
  MonthsWall,
} from "@/components/admin/ksei/months-wall"
import { ROWS_SHOWN } from "@/components/k/bounded-rows"
import { RunId } from "@/server/archive/run"
import type { ParseCoverageMonth } from "@/server/holdings/parse-coverage"
import type {
  AbsentMonth,
  HeldMonth,
  KseiCoverage,
  KseiMonth,
} from "@/server/ksei/coverage"

import { mountAt, renderAt } from "../../../support/render-at.tsx"

// The server functions, which a browser calls over HTTP.
const { count, start } = vi.hoisted(() => ({
  count: vi.fn<(call: { data: { date: string } }) => Promise<number>>(),
  start: vi.fn<() => Promise<{ readonly id: string }>>(),
}))
vi.mock("@/server/admin/ksei.functions", () => ({
  deepBackfillKseiFn: start,
  kseiStocksParsedFn: count,
  parseKseiNowFn: start,
  runKseiNowFn: start,
}))

// React's `act` warns outside a test environment that declares itself, and
// ui-sdk only warns of a broken pattern unless strict.
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  __UI_SDK_STRICT__: true,
})

const sha = (digit: string) => digit.repeat(64)

const STATISTICS = "securities-statistics"
const HOLDINGS = "securities-holdings"

const NEVER: AbsentMonth = { state: "never-looked-for", probe: null }

// Never looked for, its probe's outcome as given.
const probed = (
  probe: Extract<AbsentMonth, { state: "never-looked-for" }>["probe"]
): AbsentMonth => ({ state: "never-looked-for", probe })

const version = (
  kind: string,
  date: string,
  digit: string,
  archivedAt: string
): HeldMonth["versions"][0] => ({
  date,
  sha256: sha(digit),
  key: `reports/${kind}/${date}/${sha(digit)}.zip`,
  archivedAt,
  bytes: 138_000,
})

const held = (date: string): HeldMonth => ({
  state: "held",
  versions: [version(STATISTICS, date, "1", "2026-11-02T03:00:00.000Z")],
  parse: null,
})

const parsed = (
  date: string,
  state: Exclude<ParseCoverageMonth["state"], "empty"> = "parsed",
  detail: Partial<ParseCoverageMonth> = {}
): HeldMonth => ({
  state: state === "failed" ? "parse-failed" : state,
  versions: [version(HOLDINGS, date, "2", "2026-11-02T03:00:00.000Z")],
  parse: {
    date,
    state,
    newestSha256: sha("2"),
    parsed: {
      sha256: sha("2"),
      parserVersion: 3,
      parsedAt: "2026-11-02T04:00:00.000Z",
    },
    staleCauses: [],
    failure: null,
    ...detail,
  },
})

// 2024 to October 2026, with `months` in place of never looked for.
const coverage = (
  months: Readonly<Record<string, readonly [KseiMonth, KseiMonth]>> = {},
  last = 10
): KseiCoverage => ({
  years: [2024, 2025, 2026].map((year) => ({
    year,
    months: Array.from({ length: year === 2026 ? last : 12 }, (_, i) => {
      const month = `${year}-${String(i + 1).padStart(2, "0")}`
      if (month < "2024-11") return null
      const [statistics, holdings] = months[month] ?? [NEVER, NEVER]
      return {
        month,
        kinds: { [STATISTICS]: statistics, [HOLDINGS]: holdings },
      }
    }),
  })),
  newestEnded: "2026-10",
})

let root: Root
let container: HTMLElement
beforeEach(() => {
  count.mockResolvedValue(953)
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  start.mockReset()
  count.mockReset()
})

type WallProps = Parameters<typeof MonthsWall>[0]

// Gives the wall a refreshed page's props.
let refresh = (_: WallProps) => {}

const show = (props: Partial<WallProps> = {}) => {
  const first: WallProps = {
    coverage: coverage(),
    deep: undefined,
    deepEnd: undefined,
    inProgress: false,
    runsSchedule: true,
    ...props,
  }
  function Page() {
    const [shown, setShown] = useState(first)
    refresh = setShown
    return <MonthsWall {...shown} />
  }
  return mountAt(root, "/", () => <Page />)
}

const month = (name: string) => {
  const button = [
    ...container.querySelectorAll<HTMLButtonElement>("table button"),
  ].find((each) => each.getAttribute("aria-label")?.startsWith(`${name}.`))
  if (button === undefined) throw new Error(`no ${name}`)
  return button
}

const press = (name: string) => act<void>(() => month(name).click())

const selected = () =>
  [...container.querySelectorAll('table [aria-pressed="true"]')].map((each) =>
    each.getAttribute("aria-label")?.split(".").at(0)
  )

// The panel's kinds, each as its text, after the month's own.
const panel = () => {
  const heading = container.querySelector("h3")
  const section = heading?.closest("section")
  return {
    header: section?.querySelector("header")?.textContent,
    kinds: [...(section?.querySelectorAll("section") ?? [])].map(
      ({ textContent }) => textContent
    ),
  }
}

const key = (name: string, init: KeyboardEventInit = {}) =>
  act<void>(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: name,
        bubbles: true,
        cancelable: true,
        ...init,
      })
    )
  })

const focused = () =>
  document.activeElement?.getAttribute("aria-label")?.split(".").at(0)

describe("the months wall", () => {
  test("has a row per year, newest first, and a button per month, blank before the first", async () => {
    await show()
    expect(
      [...container.querySelectorAll("tbody th")].map((th) => th.textContent)
    ).toEqual(["2026", "2025", "2024"])
    expect(
      [...container.querySelectorAll("tbody tr")].map(
        (row) => row.querySelectorAll("button").length
      )
    ).toEqual([10, 12, 2])
  })

  test("names each month with both kinds' states", async () => {
    await show({
      coverage: coverage({
        "2025-01": [held("2025-01-31"), parsed("2025-01-31")],
        "2025-02": [{ state: "not-found" }, parsed("2025-02-28", "stale")],
        "2025-03": [NEVER, parsed("2025-03-27", "failed")],
        "2025-04": [held("2025-04-30"), parsed("2025-04-30", "not-parsed")],
        "2026-10": [
          { state: "not-archived-yet", deadline: "2026-11-07T03:00:00.000Z" },
          NEVER,
        ],
      }),
    })
    const name = (of: string) => month(of).getAttribute("aria-label")
    expect(name("January 2025")).toBe(
      "January 2025. Securities statistics: Held. Securities holdings: Parsed."
    )
    expect(name("February 2025")).toBe(
      "February 2025. Securities statistics: Not found. Securities holdings: Stale."
    )
    expect(name("March 2025")).toBe(
      "March 2025. Securities statistics: Never looked for. Securities holdings: Parse failed."
    )
    expect(name("April 2025")).toBe(
      "April 2025. Securities statistics: Held. Securities holdings: Held, not parsed yet."
    )
    expect(name("October 2026")).toBe(
      "October 2026. Securities statistics: Not archived yet. Securities holdings: Never looked for."
    )
    expect(month("October 2026").title).toBe(name("October 2026"))
  })

  test("gives each state its own shape, the parsed and the held the same", async () => {
    await show()
    const marks = [
      ...container.querySelectorAll('[aria-label="Legend"] li'),
    ].map((item) => ({
      name: item.textContent,
      shape: item.querySelector("svg")?.innerHTML ?? "none",
    }))
    expect(marks.map(({ name }) => name)).toEqual([
      "Parsed, or held",
      "Stale",
      "Parse failed",
      "Held, not parsed yet",
      "Empty",
      "Not archived yet",
      "Late",
      "Not found",
      "Never looked for",
    ])
    expect(new Set(marks.map(({ shape }) => shape)).size).toBe(marks.length)
  })

  test("selects the newest ended month on load, and the one pressed", async () => {
    // November is running, and held early.
    await show({
      coverage: coverage({ "2026-11": [held("2026-11-13"), NEVER] }, 11),
    })
    expect(selected()).toEqual(["October 2026"])
    expect(panel().header).toBe("October 2026")
    await press("November 2026")
    expect(selected()).toEqual(["November 2026"])
    // Pressing it again leaves it selected.
    await press("November 2026")
    expect(selected()).toEqual(["November 2026"])
    expect(panel().header).toBe("November 2026Period end 2026-11-13")
  })

  test("keeps the selected month, and the focus, as a refresh adds a row above", async () => {
    await show()
    await press("March 2025")
    await act<void>(() => month("March 2025").focus())
    const { years } = coverage()
    await act<void>(() =>
      refresh({
        coverage: {
          years: [
            ...years,
            {
              year: 2027,
              months: [
                {
                  month: "2027-01",
                  kinds: { [STATISTICS]: NEVER, [HOLDINGS]: NEVER },
                },
              ],
            },
          ],
          newestEnded: "2027-01",
        },
        deep: undefined,
        deepEnd: undefined,
        inProgress: false,
        runsSchedule: true,
      })
    )
    expect(selected()).toEqual(["March 2025"])
    expect(focused()).toBe("March 2025")
    expect(panel().header).toBe("March 2025")
  })
})

describe("the months wall's keyboard", () => {
  test("has one tab stop, the selected month", async () => {
    await show()
    expect(
      [...container.querySelectorAll('table [tabindex="0"]')].map((each) =>
        each.getAttribute("aria-label")?.split(".").at(0)
      )
    ).toEqual(["October 2026"])
  })

  test("moves by month and by year, and stays at an edge", async () => {
    await show()
    await act<void>(() => month("October 2026").focus())
    await key("ArrowRight")
    expect(focused()).toBe("October 2026")
    await key("ArrowLeft")
    expect(focused()).toBe("September 2026")
    await key("ArrowDown")
    expect(focused()).toBe("September 2025")
    // September 2024 is before the archive's first month.
    await key("ArrowDown")
    expect(focused()).toBe("September 2025")
    await key("End")
    expect(focused()).toBe("December 2025")
    // December 2026 has not ended.
    await key("ArrowUp")
    expect(focused()).toBe("December 2025")
    await key("ArrowRight")
    expect(focused()).toBe("December 2025")
    await key("Home")
    expect(focused()).toBe("January 2025")
    await key("ArrowUp")
    expect(focused()).toBe("January 2026")
    await key("End", { ctrlKey: true })
    expect(focused()).toBe("December 2024")
    await key("Home", { ctrlKey: true })
    expect(focused()).toBe("January 2026")
    // Moving selects nothing.
    expect(selected()).toEqual(["October 2026"])
  })

  test("leaves a key with Alt, as the browser's Back", async () => {
    await show()
    await act<void>(() => month("October 2026").focus())
    await key("ArrowLeft", { altKey: true })
    expect(focused()).toBe("October 2026")
  })
})

describe("the month panel", () => {
  test("lists every version, newest first, the newest's key and the parse detail", async () => {
    const statistics: HeldMonth = {
      state: "held",
      versions: [
        version(STATISTICS, "2026-10-30", "a", "2026-11-09T03:00:00.000Z"),
        version(STATISTICS, "2026-10-30", "b", "2026-11-02T03:00:00.000Z"),
      ],
      parse: null,
    }
    await show({
      coverage: coverage({ "2026-10": [statistics, parsed("2026-10-30")] }),
    })
    const { header, kinds } = panel()
    expect(header).toBe("October 2026Period end 2026-10-30")
    expect(kinds[0]).toBe(
      "Securities statisticsHeld" +
        "VersionsNov 09, 2026, 10:00 WIBaaaaaaaaaaaa138 KB" +
        "Nov 02, 2026, 10:00 WIBbbbbbbbbbbbb138 KB" +
        `Archive keyreports/securities-statistics/2026-10-30/${sha("a")}.zip`
    )
    expect(kinds[1]).toBe(
      "Securities holdingsParsed" +
        "ArchivedNov 02, 2026, 10:00 WIB222222222222138 KB" +
        `Archive keyreports/securities-holdings/2026-10-30/${sha("2")}.zip` +
        "Parsed from222222222222Parser version3" +
        "Parsed atNov 02, 2026, 11:00 WIBStocks953"
    )
    expect(count.mock.calls).toEqual([[{ data: { date: "2026-10-30" } }]])
  })

  test("counts the selected month's stocks once, not on each refresh", async () => {
    const months = () =>
      coverage({
        "2026-09": [NEVER, parsed("2026-09-30")],
        "2026-10": [NEVER, parsed("2026-10-30")],
      })
    const props = {
      deep: undefined,
      deepEnd: undefined,
      inProgress: true,
      runsSchedule: true,
    }
    await show({ ...props, coverage: months() })
    for (let read = 0; read < 3; read++)
      await act<void>(() => refresh({ ...props, coverage: months() }))
    const dates = () => count.mock.calls.map(([{ data }]) => data.date)
    expect(dates()).toEqual(["2026-10-30"])
    await press("September 2026")
    expect(dates()).toEqual(["2026-10-30", "2026-09-30"])
  })

  test("says whose each period end is when they differ, and names a version's own", async () => {
    const holdings = parsed("2026-10-30")
    await show({
      coverage: coverage({
        "2026-10": [
          held("2026-10-29"),
          {
            ...holdings,
            versions: [
              holdings.versions[0],
              version(HOLDINGS, "2026-10-28", "c", "2026-11-01T03:00:00.000Z"),
            ],
          },
        ],
      }),
    })
    const { header, kinds } = panel()
    expect(header).toBe(
      "October 2026Period ends 2026-10-29 (Securities statistics), 2026-10-30 (Securities holdings)"
    )
    expect(kinds[1]).toContain("cccccccccccc138 KBperiod end 2026-10-28")
  })

  test("says why a stale month is stale, and a failed one's failure and run", async () => {
    await show({
      coverage: coverage({
        "2026-09": [
          NEVER,
          parsed("2026-09-30", "stale", {
            staleCauses: ["newer-version", "parser-updated"],
          }),
        ],
        "2026-10": [
          NEVER,
          parsed("2026-10-30", "failed", {
            parsed: null,
            failure: {
              message: "Row 214 doesn't add up",
              run: RunId.make("cron-2026-11-02"),
            },
          }),
        ],
      }),
    })
    expect(panel().kinds[1]).toContain(
      "ParsedNot yetFailureRow 214 doesn't add upRuncron-2026-11-02"
    )
    await press("September 2026")
    expect(panel().kinds[1]).toContain(
      "Stale becauseNewer version archived, parser updated"
    )
  })

  test("names a month's latest non-empty period end, and says why an empty month has none", async () => {
    const report = parsed("2026-09-29", "not-parsed", { parsed: null })
    const empty = (date: string, lookedForAgain: boolean): HeldMonth => ({
      state: "empty",
      versions: [version(HOLDINGS, date, "e", "2026-11-01T03:00:00.000Z")],
      parse: {
        date,
        state: "empty",
        newestSha256: sha("e"),
        parsed: null,
        staleCauses: [],
        failure: null,
      },
      lookedForAgain,
    })
    await show({
      coverage: coverage({
        "2026-08": [NEVER, empty("2026-08-31", true)],
        "2026-09": [
          NEVER,
          {
            ...report,
            versions: [
              version(HOLDINGS, "2026-09-30", "e", "2026-11-01T03:00:00.000Z"),
              report.versions[0],
            ],
          },
        ],
        "2026-10": [NEVER, empty("2026-10-30", false)],
      }),
      deep: { finishedAt: "2026-11-02T03:00:00.000Z" },
    })
    expect(month("October 2026").getAttribute("aria-label")).toBe(
      "October 2026. Securities statistics: Never looked for. Securities holdings: Empty."
    )
    expect(panel().kinds[1]).toContain(
      "Each report the archive holds of it has no equity in it. The next Deep backfill looks for its report on earlier days."
    )
    expect(panel().kinds[1]).toContain("ParsedNothing: it holds no equity")
    await press("September 2026")
    expect(panel().header).toBe("September 2026Period end 2026-09-29")
    await press("August 2026")
    expect(panel().kinds[1]).toContain(
      "The Deep backfill that ended Nov 02, 2026, 10:00 WIB looked for another on earlier days, and KSEI had none."
    )
  })

  test("says why an absent month is absent, guessing no period end", async () => {
    await show({
      coverage: coverage({
        "2026-10": [
          { state: "not-archived-yet", deadline: "2026-11-07T03:00:00.000Z" },
          { state: "not-found" },
        ],
        "2025-08": [probed({ outcome: "failed", message: "timed out" }), NEVER],
        "2025-07": [
          probed({
            outcome: "not-stored",
            filename: "StatisEfek20250731.txt.zip",
          }),
          probed({ outcome: "nothing-stored" }),
        ],
      }),
      deep: { finishedAt: "2026-11-14T03:42:00.000Z" },
    })
    expect(panel()).toEqual({
      header: "October 2026",
      kinds: [
        "Securities statisticsNot archived yetDue by the archive run at Nov 07, 2026, 10:00 WIB.",
        "Securities holdingsNot foundThe Deep backfill that ended Nov 14, 2026, 10:42 WIB looked for it, and KSEI had no file.",
      ],
    })
    await press("August 2025")
    expect(panel().kinds).toEqual([
      "Securities statisticsNever looked forThe Deep backfill that ended Nov 14, 2026, 10:42 WIB couldn't probe its year:timed out",
      "Securities holdingsNever looked forKSEI no longer lists it, and the Deep backfill that ended Nov 14, 2026, 10:42 WIB didn't probe for it.",
    ])
    await press("July 2025")
    expect(panel().kinds).toEqual([
      "Securities statisticsNever looked forThe Deep backfill that ended Nov 14, 2026, 10:42 WIB couldn't store its file:StatisEfek20250731.txt.zip",
      "Securities holdingsNever looked forThe Deep backfill that ended Nov 14, 2026, 10:42 WIB looked for it and stored no file.",
    ])
  })

  test("names no archive run as a deadline on a stage that runs no schedule", async () => {
    await show({
      coverage: coverage({
        "2026-10": [
          { state: "not-archived-yet", deadline: "2026-11-07T03:00:00.000Z" },
          held("2026-10-30"),
        ],
      }),
      runsSchedule: false,
    })
    expect(panel().kinds[0]).toBe(
      "Securities statisticsNot archived yetThis stage runs no schedule. Run now stores it if KSEI lists it."
    )
  })

  test("gives a late month's deadline and why it is late", async () => {
    await show({
      coverage: coverage({
        "2026-10": [
          { state: "late", deadline: "2026-11-07T03:00:00.000Z" },
          held("2026-10-30"),
        ],
      }),
    })
    expect(month("October 2026").getAttribute("aria-label")).toBe(
      "October 2026. Securities statistics: Late. Securities holdings: Held."
    )
    expect(panel().kinds[0]).toBe(
      "Securities statisticsLateIt was due by the archive run at Nov 07, 2026, 10:00 WIB. A run since read KSEI's list, and the archive still lacks it."
    )
    expect(
      container.querySelector("h3")?.closest("section")?.querySelector("button")
    ).toBeNull()
  })

  test("says no Deep backfill has looked before any", async () => {
    await show()
    expect(panel().kinds[0]).toContain(
      "no Deep backfill has recorded looking for it."
    )
  })
})

test("server-renders at most the bound of a month's versions", async () => {
  const [newest] = held("2026-10-30").versions
  const html = await renderAt("/", () => (
    <MonthsWall
      coverage={coverage({
        "2026-10": [
          {
            ...held("2026-10-30"),
            versions: [
              newest,
              ...Array.from({ length: ROWS_SHOWN }, (_, n) => ({
                ...newest,
                sha256: String(n).padStart(64, "0"),
              })),
            ],
          },
          NEVER,
        ],
      })}
      deep={undefined}
      deepEnd={undefined}
      inProgress={false}
      runsSchedule
    />
  ))
  const list = html.split('aria-label="Securities statistics versions"')[1]
  expect(list?.split("</ul>")[0]?.match(/<li/g)).toHaveLength(ROWS_SHOWN)
})

describe("under the wall", () => {
  const counts = () =>
    [...container.querySelectorAll('[aria-label="Months per kind"] li')].map(
      ({ textContent }) => textContent
    )
  const deepButton = () =>
    [...container.querySelectorAll("button")].find(
      ({ textContent }) => textContent === "Deep backfill"
    )

  test("counts each kind's months held, not found and never looked for", async () => {
    await show({
      coverage: coverage({
        "2025-01": [held("2025-01-31"), parsed("2025-01-31")],
        "2025-02": [{ state: "not-found" }, parsed("2025-02-28", "failed")],
        "2026-10": [
          { state: "not-archived-yet", deadline: "2026-11-07T03:00:00.000Z" },
          NEVER,
        ],
      }),
    })
    // Of 24 months.
    expect(counts()).toEqual([
      "Securities statistics: 1 held, 1 not found, 21 never looked for.",
      "Securities holdings: 2 held, 22 never looked for.",
    ])
  })

  test("says how the last Deep backfill ended, or that none has run", async () => {
    await show({
      deepEnd: {
        startedAt: "2026-11-14T03:02:00.000Z",
        finishedAt: "2026-11-14T03:42:00.000Z",
        outcome: "partial",
      },
    })
    expect(container.textContent).toContain(
      "Last Deep backfill ended Nov 14, 2026, 10:42 WIBPartial"
    )
    const without: WallProps = {
      coverage: coverage(),
      deep: undefined,
      deepEnd: undefined,
      inProgress: false,
      runsSchedule: true,
    }
    // It died unrecorded.
    await act<void>(() =>
      refresh({
        ...without,
        deepEnd: {
          startedAt: "2026-11-14T03:02:00.000Z",
          finishedAt: null,
          outcome: "failed",
        },
      })
    )
    expect(container.textContent).toContain(
      "Last Deep backfill started Nov 14, 2026, 10:02 WIBFailed"
    )
    await act<void>(() => refresh(without))
    expect(container.textContent).toContain("No Deep backfill has run yet.")
  })

  test("asks before it starts a Deep backfill", async () => {
    start.mockResolvedValue({ id: "deep-1" })
    await show()
    await act<void>(() => deepButton()?.click())
    expect(start).not.toHaveBeenCalled()
    const dialog = document.querySelector("[role=dialog]")
    expect(dialog?.textContent).toContain("Start a deep backfill?")
    const confirm = [...(dialog?.querySelectorAll("button") ?? [])].find(
      ({ textContent }) => textContent === "Deep backfill"
    )
    await act<void>(() => confirm?.click())
    expect(start).toHaveBeenCalledOnce()
  })

  test("doesn't start one while a run is in progress", async () => {
    await show({ inProgress: true })
    expect(deepButton()?.getAttribute("aria-disabled")).toBe("true")
    expect(container.textContent).toContain("A run is in progress")
  })
})

test("the footer line gives the archive's reports and size", async () => {
  await mountAt(root, "/", () => (
    <KseiArchiveHolds totals={{ reports: 193, bytes: 27_400_000 }} />
  ))
  expect(container.textContent).toBe("The archive holds 193 reports, 27.4 MB.")
  await mountAt(root, "/", () => (
    <KseiArchiveHolds totals={{ reports: 0, bytes: 0 }} />
  ))
  expect(container.textContent).toBe("No KSEI report is archived yet.")
})
