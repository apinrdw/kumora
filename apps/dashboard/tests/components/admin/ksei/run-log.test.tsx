// @vitest-environment happy-dom
import { Schema } from "effect"
import { act, type ComponentProps, useEffect, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { KseiDayLog } from "@/components/admin/ksei/run-log"
import { ROWS_SHOWN } from "@/components/k/bounded-rows"
import type { DayLogFilter } from "@/lib/day-log"
import { RunId } from "@/server/archive/run"
import type { KseiLoggedRun, OpenedKseiRun } from "@/server/ksei/logged-runs"
import { type DeepFinds, KseiRunResult } from "@/server/ksei/run-result"
import type { ScheduledKseiRun } from "@/server/ksei/schedule"

import { mountAt, renderAt } from "../../../support/render-at.tsx"

const server = vi.hoisted(() => ({
  open: vi.fn<
    (call: { data: { kind: string; id: string } }) => Promise<unknown>
  >(),
}))
vi.mock("@/server/admin/ksei.functions", () => ({ kseiRunFn: server.open }))

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

// 22:00 WIB on Dec 1.
const NOW = "2026-12-01T15:00:00.000Z"

type ArchiveRun = Extract<KseiLoggedRun, { kind: "archive" }>
type ParseRun = Exclude<KseiLoggedRun, ArchiveRun>

const shared = (startedAt: string) => ({
  id: RunId.make(`cron-${startedAt.slice(0, 10)}`),
  trigger: "cron" as const,
  startedAt,
  finishedAt: startedAt,
  outcome: "complete" as const,
})

const archiveRun = (
  startedAt: string,
  run: Partial<ArchiveRun> = {}
): ArchiveRun => ({
  ...shared(startedAt),
  kind: "archive",
  reportsAdded: 0,
  newVersions: 0,
  md5MismatchCount: 0,
  listingFailureCount: 0,
  notStoredCount: 0,
  probeFailureCount: null,
  ...run,
})

const parseRun = (
  startedAt: string,
  run: Partial<ParseRun> = {}
): ParseRun => ({
  ...shared(startedAt),
  kind: "parse-securities-holdings",
  monthsParsed: 0,
  parseFailureCount: 0,
  ...run,
})

// A quiet day's KSEI parse run and KSEI archive run, newest first.
const quietDay = (date: string): ReadonlyArray<KseiLoggedRun> => [
  parseRun(`${date}T04:00:00.000Z`),
  archiveRun(`${date}T03:00:00.000Z`),
]

// `count` quiet days from November `last` back.
const quietDays = (last: number, count: number) =>
  Array.from({ length: count }, (_, day) =>
    quietDay(`2026-11-${String(last - day).padStart(2, "0")}`)
  ).flat()

// The log as its page holds it, its filter in the URL.
function Log(
  log: Omit<ComponentProps<typeof KseiDayLog>, "filter" | "onFilter">
) {
  const [filter, setFilter] = useState<DayLogFilter>("all")
  return <KseiDayLog {...log} filter={filter} onFilter={setFilter} />
}

let root: Root
let container: HTMLElement
beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
})
afterEach(async () => {
  server.open.mockReset()
  await act(async () => root.unmount())
  container.remove()
})

// Mounts the log, and gives what reloads it with other runs, at another time.
const show = async (
  first: ReadonlyArray<KseiLoggedRun>,
  scheduled: ReadonlyArray<ScheduledKseiRun> = []
) => {
  let set = (_: { runs: ReadonlyArray<KseiLoggedRun>; now: string }) => {}
  const Page = () => {
    const [page, setPage] = useState({ runs: first, now: NOW })
    useEffect(() => {
      set = setPage
    }, [])
    return <Log {...page} scheduled={scheduled} />
  }
  await mountAt(root, "/", () => <Page />)
  return (runs: ReadonlyArray<KseiLoggedRun>, now = NOW) =>
    act(async () => set({ runs, now }))
}

// Each day's heading, then each of its rows, then its fold's button.
const log = () =>
  [
    ...container.querySelectorAll(
      "h3, h4, li, :not(li) > button[aria-expanded]"
    ),
  ].map((element) =>
    element.tagName === "LI"
      ? [...element.querySelectorAll("button > :not(svg)")]
          .map((cell) => cell.textContent.trim())
          .join(" | ")
      : element.textContent.trim()
  )

const button = (name: RegExp) => {
  const found = [...container.querySelectorAll("button")].find((element) =>
    name.test(element.textContent)
  )
  if (found === undefined) throw new Error(`no button ${name}`)
  return found
}
const click = (name: RegExp) => act(async () => button(name).click())

describe("the KSEI day log", () => {
  test("says no run happened in the past 30 days before any run", async () => {
    await show([])
    expect(container.textContent).toContain("No run in the past 30 days.")
    expect(container.textContent).toContain("Runs are kept 30 days.")
  })

  test("shows today's scheduled runs, apart from the quiet days under them", async () => {
    const reload = await show(quietDays(30, 3), [
      { job: "parse", at: "2026-12-01T04:00:00.000Z" },
      { job: "archive", at: "2026-12-01T03:00:00.000Z" },
    ])
    const scheduled = () =>
      [...container.querySelectorAll('ol[aria-label="Still to come"] li')].map(
        ({ textContent }) => textContent.trim()
      )
    const headings = () =>
      [...container.querySelectorAll("h3")].map((h3) => h3.textContent.trim())
    expect(headings()).toEqual(["Today Tue, Dec 1", "Nov 28 to Nov 30"])
    expect(scheduled()).toEqual([
      "11:00 Parse run Scheduled",
      "10:00 Archive run Scheduled",
    ])
    expect(button(/nothing new/).textContent).toContain("3 days, 6 runs")
    // With a run of today, they stay above it.
    await reload([
      archiveRun("2026-12-01T02:00:00.000Z", { trigger: "admin" }),
      ...quietDays(30, 3),
    ])
    expect(headings()).toEqual(["Today Tue, Dec 1", "Nov 28 to Nov 30"])
    expect(scheduled()).toHaveLength(2)
  })

  test("names a Deep backfill apart from an archive run", async () => {
    await show([
      parseRun("2026-12-01T04:00:00.000Z"),
      archiveRun("2026-12-01T03:30:00.000Z", {
        trigger: "deep",
        probeFailureCount: 0,
      }),
      archiveRun("2026-12-01T03:00:00.000Z"),
    ])
    expect(log()).toEqual([
      "Today Tue, Dec 1",
      "11:00 | Parse run | Complete | Nothing new",
      "10:30 | Deep backfill | Complete | Nothing new",
      "10:00 | Archive run | Complete | Nothing new",
    ])
  })

  test("words each run by the counts it recorded", async () => {
    const at = "2026-12-01T03:00:00.000Z"
    const reload = await show([])
    const result = async (run: KseiLoggedRun) => {
      await reload([run])
      return log()[1]?.split(" | ").at(-1)
    }
    expect(
      await result(
        archiveRun(at, {
          outcome: "partial",
          reportsAdded: 2,
          newVersions: 1,
          md5MismatchCount: 1,
          notStoredCount: 3,
          listingFailureCount: 1,
        })
      )
    ).toBe(
      "Stored 2 reports and 1 new version, 1 MD5 differs, 3 not stored, 1 listing not read"
    )
    expect(await result(archiveRun(at, { md5MismatchCount: 2 }))).toBe(
      "2 MD5s differ"
    )
    expect(
      await result(
        archiveRun(at, {
          trigger: "deep",
          outcome: "partial",
          probeFailureCount: 2,
        })
      )
    ).toBe("2 probes failed")
    expect(await result(archiveRun(at, { outcome: "failed" }))).toBe(
      "Nothing stored"
    )
    expect(
      await result(archiveRun(at, { outcome: "running", finishedAt: null }))
    ).toBe("In progress")
    // The server shows a run that ended without its summary as failed.
    expect(
      await result(archiveRun(at, { outcome: "failed", finishedAt: null }))
    ).toBe("Ended without recording its result")
    expect(
      await result(
        parseRun(at, {
          outcome: "partial",
          monthsParsed: 1,
          parseFailureCount: 2,
        })
      )
    ).toBe("Parsed 1 month, 2 parse failures")
    expect(await result(parseRun(at, { outcome: "failed" }))).toBe(
      "Nothing parsed"
    )
  })
})

describe("the KSEI day log's quiet days", () => {
  test("next to each other are one line, with every day of the 30 showing and today in full", async () => {
    await show([
      ...quietDay("2026-12-01"),
      ...quietDays(30, 10),
      ...quietDays(20, 1).slice(0, 1),
      archiveRun("2026-11-20T03:00:00.000Z", {
        outcome: "partial",
        listingFailureCount: 1,
      }),
      ...quietDays(19, 1),
      archiveRun("2026-11-18T03:00:00.000Z", { reportsAdded: 2 }),
      ...quietDays(17, 15),
    ])
    expect(log()).toEqual([
      "Today Tue, Dec 1",
      "11:00 | Parse run | Complete | Nothing new",
      "10:00 | Archive run | Complete | Nothing new",
      "Nov 21 to Nov 30",
      "10 days, 20 runs, nothing new from Nov 21 to Nov 30",
      "Fri, Nov 20",
      "10:00 | Archive run | Partial | 1 listing not read",
      "1 more, nothing new on Fri, Nov 20",
      "Thu, Nov 19",
      "2 runs, nothing new on Thu, Nov 19",
      "Wed, Nov 18",
      "10:00 | Archive run | Complete | Stored 2 reports",
      "Nov 3 to Nov 17",
      "15 days, 30 runs, nothing new from Nov 3 to Nov 17",
    ])
    expect(container.textContent).not.toContain("Show all")
  })

  test("open to each day's runs, and fold again", async () => {
    await show(quietDays(30, 2))
    const folded = [
      "Nov 29 to Nov 30",
      "2 days, 4 runs, nothing new from Nov 29 to Nov 30",
    ]
    expect(log()).toEqual(folded)
    const fold = button(/^2 days/)
    expect(fold.getAttribute("aria-expanded")).toBe("false")
    await act(async () => fold.click())
    expect(fold.getAttribute("aria-expanded")).toBe("true")
    expect(log()).toEqual([
      "Nov 29 to Nov 30",
      "Mon, Nov 30",
      "11:00 | Parse run | Complete | Nothing new",
      "10:00 | Archive run | Complete | Nothing new",
      "Sun, Nov 29",
      "11:00 | Parse run | Complete | Nothing new",
      "10:00 | Archive run | Complete | Nothing new",
      "2 days, 4 runs, nothing new from Nov 29 to Nov 30",
    ])
    await act(async () => fold.click())
    expect(log()).toEqual(folded)
  })

  test("stop at a run whose MD5 differs", async () => {
    await show([
      ...quietDays(30, 2),
      parseRun("2026-11-28T04:00:00.000Z"),
      archiveRun("2026-11-28T03:00:00.000Z", { md5MismatchCount: 1 }),
      ...quietDays(27, 2),
    ])
    expect(log()).toEqual([
      "Nov 29 to Nov 30",
      "2 days, 4 runs, nothing new from Nov 29 to Nov 30",
      "Sat, Nov 28",
      "10:00 | Archive run | Complete | 1 MD5 differs",
      "1 more, nothing new on Sat, Nov 28",
      "Nov 26 to Nov 27",
      "2 days, 4 runs, nothing new from Nov 26 to Nov 27",
    ])
  })

  test("show unfolded under a filter, and an empty one says so", async () => {
    await show([
      archiveRun("2026-11-30T02:00:00.000Z", { trigger: "deep" }),
      ...quietDays(29, 2),
    ])
    await click(/^Archive$/)
    expect(log()).toEqual([
      "Mon, Nov 30",
      "09:00 | Deep backfill | Complete | Nothing new",
      "Sun, Nov 29",
      "10:00 | Archive run | Complete | Nothing new",
      "Sat, Nov 28",
      "10:00 | Archive run | Complete | Nothing new",
    ])
    await click(/^Parse$/)
    expect(log()).toEqual([
      "Sun, Nov 29",
      "11:00 | Parse run | Complete | Nothing new",
      "Sat, Nov 28",
      "11:00 | Parse run | Complete | Nothing new",
    ])
    await click(/^Not complete$/)
    expect(container.textContent).toContain(
      "Every run of the past 30 days is complete."
    )
  })

  test("stay open over a filter, a reload and a day that joins them", async () => {
    const reload = await show([...quietDay("2026-12-01"), ...quietDays(30, 2)])
    const fold = button(/^2 days/)
    await act(async () => fold.click())
    fold.focus()
    const opened = () => container.querySelectorAll("li").length
    expect(opened()).toBe(6)
    await reload([...quietDay("2026-12-01"), ...quietDays(30, 2)])
    expect(opened()).toBe(6)
    // Past midnight, the day before is quiet too.
    await reload(
      [...quietDay("2026-12-01"), ...quietDays(30, 2)],
      "2026-12-01T17:30:00.000Z"
    )
    expect(log()[0]).toBe("Nov 29 to Dec 1")
    expect(opened()).toBe(6)
    expect(document.activeElement).toBe(fold)
    await click(/^Not complete$/)
    await click(/^All$/)
    expect(opened()).toBe(6)
    await click(/^3 days/)
    expect(opened()).toBe(0)
  })

  test("keep the focus and their opened runs as their oldest day leaves and one joins", async () => {
    server.open.mockReturnValue(new Promise(() => {}))
    const reload = await show([...quietDay("2026-12-01"), ...quietDays(30, 3)])
    const fold = button(/^3 days/)
    await act(async () => fold.click())
    // Today's two runs come first.
    const inside = [...container.querySelectorAll<HTMLElement>("li button")].at(
      2
    )
    await act(async () => inside?.click())
    fold.focus()
    const steps: ReadonlyArray<readonly [runs: number, now: string]> = [
      // The oldest day leaves the 30.
      [2, NOW],
      // The day before joins, and the oldest leaves, at once.
      [1, "2026-12-01T17:30:00.000Z"],
    ]
    for (const [days, now] of steps) {
      await reload([...quietDay("2026-12-01"), ...quietDays(30, days)], now)
      expect(document.activeElement).toBe(fold)
      expect(fold.isConnected).toBe(true)
      expect(inside?.isConnected).toBe(true)
      expect(inside?.getAttribute("aria-expanded")).toBe("true")
    }
  })

  test("keep the focus as one day is left of two", async () => {
    const reload = await show(quietDays(30, 2))
    const fold = button(/^2 days/)
    fold.focus()
    await reload(quietDays(30, 1))
    expect(log()).toEqual(["Mon, Nov 30", "2 runs, nothing new on Mon, Nov 30"])
    expect(document.activeElement).toBe(fold)
    await reload(quietDays(30, 2))
    expect(document.activeElement).toBe(fold)
  })

  test("stay open as the day that was opened leaves one that joined it", async () => {
    const today = quietDay("2026-12-01")
    const past = "2026-12-01T17:30:00.000Z"
    const reload = await show([...today, ...quietDays(30, 1)])
    await click(/nothing new on Mon, Nov 30/)
    await reload([...today, ...quietDays(30, 1)], past)
    await reload(today, past)
    expect(log()).toEqual([
      "Tue, Dec 1",
      "11:00 | Parse run | Complete | Nothing new",
      "10:00 | Archive run | Complete | Nothing new",
      "2 runs, nothing new on Tue, Dec 1",
    ])
  })

  test("that a run splits keep their keys apart", async () => {
    const reload = await show(quietDays(30, 5))
    button(/^5 days/).focus()
    await reload([
      ...quietDays(30, 2),
      archiveRun("2026-11-28T03:00:00.000Z", { reportsAdded: 1 }),
      ...quietDays(27, 2),
    ])
    expect(log().filter((row) => row.startsWith("2 days"))).toEqual([
      "2 days, 4 runs, nothing new from Nov 29 to Nov 30",
      "2 days, 4 runs, nothing new from Nov 26 to Nov 27",
    ])
  })

  test("server-render at most the bound of rows over all the log's days", async () => {
    const html = await renderAt("/", () => (
      <Log
        scheduled={[]}
        runs={["2026-12-01", "2026-11-30"].flatMap((date) =>
          Array.from({ length: 150 }, (_, at) =>
            archiveRun(
              new Date(
                Date.parse(`${date}T12:00:00Z`) - at * 1000
              ).toISOString(),
              { id: RunId.make(`admin-${date}-${at}`), reportsAdded: 1 }
            )
          )
        )}
        now={NOW}
      />
    ))
    expect(html.match(/<li /g)).toHaveLength(ROWS_SHOWN)
  })
})

describe("opening a run of the KSEI day log", () => {
  const AT = "2026-11-20T03:00:00.000Z"
  const partial = archiveRun(AT, {
    outcome: "partial",
    reportsAdded: 1,
    md5MismatchCount: 1,
    notStoredCount: 1,
    listingFailureCount: 1,
  })
  const opened = (
    run: Partial<
      Extract<OpenedKseiRun, { kind: "archive" }>["run"]["result"]
    > = {}
  ): OpenedKseiRun => ({
    kind: "archive",
    run: {
      result: {
        ...shared(AT),
        finishedAt: "2026-11-20T03:01:12.000Z",
        outcome: "partial",
        reportsAdded: 1,
        newVersions: 0,
        reportsChecked: 70,
        md5Mismatches: ["BalanceposEfek20260930.zip"],
        listingFailures: [{ kind: "securities-holdings", message: "405" }],
        notStored: ["StatisEfek20261030.txt.zip"],
        error: null,
        deep: null,
        ...run,
      },
      inProgress: false,
      workflowStatus: null,
    },
    now: NOW,
  })
  const deep: DeepFinds = {
    foundByProbing: ["BalanceposEfek20190628.zip"],
    monthsNotFound: {
      "securities-statistics": ["2019-05", "2019-07", "2020-03"],
      "securities-holdings": [],
    },
    probeFailures: [
      { kind: "securities-holdings", year: 2021, message: "timed out" },
    ],
  }
  const detail = () => container.querySelector("section section")
  // Each term of the open run, with its value.
  const terms = () =>
    [...container.querySelectorAll("dt")].map(
      (term) =>
        `${term.textContent}: ${term.nextElementSibling?.textContent ?? ""}`
    )

  test("loads its record by kind and id, and shows it in full", async () => {
    server.open.mockResolvedValue(opened())
    // A run that isn't the last.
    await show([
      archiveRun("2026-12-01T03:00:00.000Z"),
      ...quietDays(30, 2),
      partial,
    ])
    const row = button(/Partial/)
    expect(row.getAttribute("aria-expanded")).toBe("false")
    await act(async () => row.click())
    expect(row.getAttribute("aria-expanded")).toBe("true")
    expect(server.open).toHaveBeenCalledExactlyOnceWith({
      data: { kind: "archive", id: partial.id },
    })
    expect(terms()).toEqual([
      `Run: ${partial.id}`,
      "Started by: The schedule",
      "Started: Nov 20, 10:00 WIB",
      "Took: 1 min 12 s",
      "Reports added: 1",
      "New versions: 0",
      "Reports checked: 70",
      "Not stored: 1StatisEfek20261030.txt.zip",
      "Listings not read: 1Securities holdings: 405",
      "MD5 differs: 1Its MD5 differs from KSEI's ETag. It was stored anyway.BalanceposEfek20260930.zip",
    ])
  })

  test("shows a Deep backfill's finds, months not found and probe failures", async () => {
    server.open.mockResolvedValue(
      opened({
        trigger: "deep",
        md5Mismatches: [],
        listingFailures: [],
        notStored: [],
        deep,
      })
    )
    await show([archiveRun(AT, { trigger: "deep", probeFailureCount: 1 })])
    await click(/Deep backfill/)
    expect(terms().slice(1, 2)).toEqual(["Started by: An admin"])
    expect(terms().slice(-4)).toEqual([
      "MD5 differs: 0",
      "Found by probing: 1BalanceposEfek20190628.zip",
      "Months not found: 3Securities statistics 2019: 05, 07Securities statistics 2020: 03",
      "Probes failed: 1Securities holdings 2021: timed out",
    ])
  })

  test("shows the files an old Deep backfill's record says it found from the seed", async () => {
    server.open.mockResolvedValue(
      opened(
        Schema.decodeUnknownSync(KseiRunResult)({
          ...shared(AT),
          trigger: "deep",
          reportsAdded: 1,
          newVersions: 0,
          reportsChecked: 70,
          md5Mismatches: [],
          listingFailures: [],
          notStored: [],
          error: null,
          deep: { ...deep, foundFromSeed: ["StatisEfek20230131.txt.zip"] },
        })
      )
    )
    await show([archiveRun(AT, { trigger: "deep", probeFailureCount: 1 })])
    await click(/Deep backfill/)
    expect(terms().slice(-4, -2)).toEqual([
      "Found from the seed: 1StatisEfek20230131.txt.zip",
      "Found by probing: 1BalanceposEfek20190628.zip",
    ])
  })

  test("shows a parse run's failures", async () => {
    server.open.mockResolvedValue({
      kind: "parse-securities-holdings",
      run: {
        result: {
          ...shared(AT),
          outcome: "partial",
          monthsParsed: 2,
          parseFailures: [{ date: "2026-10-30", message: "No sheet" }],
          error: null,
        },
        inProgress: false,
        workflowStatus: null,
      },
      now: NOW,
    } satisfies OpenedKseiRun)
    await show([parseRun(AT, { outcome: "partial", monthsParsed: 2 })])
    await click(/Parse run/)
    expect(server.open).toHaveBeenCalledExactlyOnceWith({
      data: { kind: "parse-securities-holdings", id: partial.id },
    })
    expect(terms().slice(-2)).toEqual([
      "Months parsed: 2",
      "Parse failures: 12026-10-30: No sheet",
    ])
  })

  test("shows a failed run's error, and no counts for one that recorded none", async () => {
    server.open.mockResolvedValue(
      opened({ outcome: "failed", finishedAt: null, error: "It errored." })
    )
    await show([archiveRun(AT, { outcome: "failed", finishedAt: null })])
    await click(/Ended without recording/)
    expect(terms().slice(3)).toEqual([
      "Took: Not recorded",
      "Counts: Not recorded",
      "Error: It errored.",
    ])
  })

  test("says it is loading, that it couldn't and tries again, or that it is gone", async () => {
    let fail = (_: unknown) => {}
    server.open.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject
        })
    )
    await show([partial])
    await click(/Partial/)
    expect(detail()?.textContent).toBe("Loading the run…")
    await act(async () => fail(new TypeError("Failed to fetch")))
    expect(detail()?.querySelector('[role="alert"]')?.textContent).toBe(
      "Couldn't load the run."
    )
    server.open.mockRejectedValueOnce(
      Response.json({ error: "NotFound", message: "Gone." }, { status: 404 })
    )
    await click(/^Try again$/)
    expect(detail()?.textContent).toBe("This run is no longer recorded.")
  })

  test("stays open inside its fold over the fold, and over a filter", async () => {
    server.open.mockResolvedValue(opened())
    await show(quietDays(30, 2))
    await click(/^2 days/)
    await click(/Archive run/)
    expect(detail()).not.toBeNull()
    await click(/^2 days/)
    expect(detail()).toBeNull()
    await click(/^2 days/)
    expect(detail()).not.toBeNull()
    await click(/^Archive$/)
    expect(detail()).not.toBeNull()
  })
})
