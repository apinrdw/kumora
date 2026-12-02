// @vitest-environment happy-dom
import { StockCode } from "@workspace/relay"
import { act, type ComponentProps, useEffect, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { ShareholdingDayLog } from "@/components/admin/shareholding/run-log"
import { ROWS_SHOWN } from "@/components/k/bounded-rows"
import type { DayLogFilter } from "@/lib/day-log"
import { RunId } from "@/server/archive/run"
import type { LoggedRun, OpenedRun } from "@/server/shareholding/logged-runs"
import type { ScheduledRuns } from "@/server/shareholding/schedule"

import { mountAt, renderAt } from "../../../support/render-at.tsx"

const server = vi.hoisted(() => ({
  open: vi.fn<
    (call: { data: { kind: string; id: string } }) => Promise<unknown>
  >(),
}))
vi.mock("@/server/admin/shareholding.functions", () => ({
  shareholdingRunFn: server.open,
}))

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

// 22:00 WIB on Dec 1.
const NOW = "2026-12-01T15:00:00.000Z"

type Kind = LoggedRun["kind"]

const shared = (startedAt: string) => ({
  id: RunId.make(`cron-${startedAt.slice(0, 13)}`),
  trigger: "cron" as const,
  startedAt,
  finishedAt: startedAt as string | null,
  outcome: "complete" as LoggedRun["outcome"],
})

const archiveRun = (
  startedAt: string,
  run: Partial<Extract<LoggedRun, { kind: "archive" }>> = {}
): LoggedRun => ({
  ...shared(startedAt),
  kind: "archive",
  reportsAdded: 0,
  newVersions: 0,
  notStoredCount: 0,
  ...run,
})

const snapshotRun = (
  startedAt: string,
  run: Partial<Extract<LoggedRun, { kind: "profile-snapshot" }>> = {}
): LoggedRun => ({
  ...shared(startedAt),
  kind: "profile-snapshot",
  changed: 0,
  failureCount: 0,
  keptCount: 0,
  ...run,
})

type ParseKind = Exclude<Kind, "archive" | "profile-snapshot">

const parseRun = (
  kind: ParseKind,
  startedAt: string,
  run: Partial<Extract<LoggedRun, { kind: ParseKind }>> = {}
): LoggedRun => ({
  ...shared(startedAt),
  kind,
  monthsParsed: 0,
  parseFailureCount: 0,
  ...run,
})

// Two archive runs and the four parse runs of a quiet day, newest first.
const quietDay = (date: string): ReadonlyArray<LoggedRun> => [
  parseRun("parse-investor-classification", `${date}T14:00:00.000Z`),
  parseRun("parse-investor-type", `${date}T14:00:00.000Z`),
  parseRun("parse-above-1", `${date}T14:00:00.000Z`),
  parseRun("parse-above-5", `${date}T14:00:00.000Z`),
  archiveRun(`${date}T13:00:00.000Z`),
  archiveRun(`${date}T06:00:00.000Z`),
]

// The log as its page holds it, its filter in the URL.
function Log(
  log: Omit<ComponentProps<typeof ShareholdingDayLog>, "filter" | "onFilter">
) {
  const [filter, setFilter] = useState<DayLogFilter>("all")
  return <ShareholdingDayLog {...log} filter={filter} onFilter={setFilter} />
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

let runs: ReadonlyArray<LoggedRun> = []
const show = async (
  shown: ReadonlyArray<LoggedRun>,
  scheduled: ReadonlyArray<ScheduledRuns> = []
) => {
  runs = shown
  await mountAt(root, "/", () => (
    <Log runs={runs} scheduled={scheduled} now={NOW} />
  ))
}

// A row's cells, inside the button that opens it: a scheduled row has none.
const rowText = (row: Element) =>
  [
    ...(row.querySelector("button") ?? row).querySelectorAll(
      ":scope > :not(svg)"
    ),
  ]
    .map((cell) => cell.textContent.trim())
    .join(" | ")

// Each day's heading, then each of its rows, then its fold's button.
const log = () =>
  [
    ...container.querySelectorAll("h3, li, :not(li) > button[aria-expanded]"),
  ].map((element) =>
    element.tagName === "LI" ? rowText(element) : element.textContent.trim()
  )

const button = (name: string | RegExp) => {
  const found = [...container.querySelectorAll("button")].find((element) =>
    typeof name === "string"
      ? element.textContent.trim() === name
      : name.test(element.textContent)
  )
  if (found === undefined) throw new Error(`no button ${name}`)
  return found
}
const click = (name: string | RegExp) => act(async () => button(name).click())

describe("the day log", () => {
  test("says no run happened in the past 30 days before any run", async () => {
    await show([])
    expect(container.textContent).toContain("Day log")
    expect(container.textContent).toContain("No run in the past 30 days.")
    expect(container.textContent).toContain("Runs are kept 30 days.")
  })

  test("groups the runs by WIB day, newest first, today in full", async () => {
    await show([
      parseRun("parse-above-5", "2026-12-01T14:00:00.000Z"),
      // Past midnight in WIB, the day before in UTC.
      archiveRun("2026-11-30T17:30:00.000Z"),
      archiveRun("2026-11-30T16:59:00.000Z", { reportsAdded: 1 }),
    ])
    expect(log()).toEqual([
      "Today Tue, Dec 1",
      "21:00 | Above-5% parse run | Complete | Nothing new",
      "00:30 | Archive run | Complete | Nothing new",
      "Mon, Nov 30",
      "23:59 | Archive run | Complete | Stored 1 report",
    ])
  })

  const TO_COME: ReadonlyArray<ScheduledRuns> = [
    { job: "parse", at: "2026-12-01T14:00:00.000Z" },
    { job: "archive", at: "2026-12-01T13:00:00.000Z" },
  ]

  test("puts today's runs still to come above its runs", async () => {
    await show(
      [
        archiveRun("2026-12-01T06:00:00.000Z"),
        archiveRun("2026-11-30T13:00:00.000Z", { reportsAdded: 1 }),
      ],
      TO_COME
    )
    expect(log()).toEqual([
      "Today Tue, Dec 1",
      "21:00 | Parse runs, all four | Scheduled",
      "20:00 | Archive run | Scheduled",
      "13:00 | Archive run | Complete | Nothing new",
      "Mon, Nov 30",
      "20:00 | Archive run | Complete | Stored 1 report",
    ])
    expect(container.querySelector("ol")?.getAttribute("aria-label")).toBe(
      "Still to come"
    )
  })

  test("shows today for its runs still to come alone", async () => {
    await show([], TO_COME)
    expect(log()).toEqual([
      "Today Tue, Dec 1",
      "21:00 | Parse runs, all four | Scheduled",
      "20:00 | Archive run | Scheduled",
    ])
    await click("Archive")
    expect(container.textContent).toContain(
      "No archive run in the past 30 days."
    )
  })

  test("a filter shows no run still to come", async () => {
    await show([archiveRun("2026-12-01T06:00:00.000Z")], TO_COME)
    for (const filter of ["Archive", "Parse", "Not complete"]) {
      await click(filter)
      expect(container.textContent).not.toContain("Scheduled")
    }
    await click("All")
    expect(container.textContent).toContain("Scheduled")
  })

  test("words each run by the counts it recorded", async () => {
    const at = "2026-12-01T06:00:00.000Z"
    const result = async (run: LoggedRun) => {
      await show([run])
      return log()[1]?.split(" | ").at(-1)
    }
    expect(
      await result(
        archiveRun(at, {
          outcome: "partial",
          reportsAdded: 2,
          newVersions: 1,
          notStoredCount: 3,
        })
      )
    ).toBe("Stored 2 reports and 1 new version, 3 not stored")
    expect(await result(archiveRun(at, { newVersions: 2 }))).toBe(
      "Stored 2 new versions"
    )
    expect(
      await result(archiveRun(at, { outcome: "partial", notStoredCount: 1 }))
    ).toBe("1 not stored")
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
      await result(parseRun("parse-above-5", at, { monthsParsed: 1 }))
    ).toBe("Parsed 1 day")
    expect(
      await result(
        parseRun("parse-above-1", at, {
          outcome: "partial",
          monthsParsed: 2,
          parseFailureCount: 1,
        })
      )
    ).toBe("Parsed 2 months, 1 parse failure")
    expect(
      await result(parseRun("parse-above-1", at, { outcome: "failed" }))
    ).toBe("Nothing parsed")
  })

  test("words a profile snapshot run by its counts", async () => {
    const at = "2026-12-01T06:00:00.000Z"
    const result = async (run: LoggedRun) => {
      await show([run])
      return log()[1]
    }
    expect(
      await result(
        snapshotRun(at, {
          outcome: "partial",
          changed: 12,
          failureCount: 2,
          keptCount: 1,
        })
      )
    ).toBe(
      "13:00 | Profile snapshot run | Partial | 12 companies changed, 2 not read, 1 with a list kept"
    )
    expect(await result(snapshotRun(at))).toContain("Nothing new")
    expect(await result(snapshotRun(at, { outcome: "failed" }))).toContain(
      "Nothing stored"
    )
  })

  test("a profile snapshot run is neither an archive run nor a parse run", async () => {
    await show(
      [
        snapshotRun("2026-12-01T06:00:00.000Z", {
          outcome: "partial",
          keptCount: 1,
        }),
        // A quiet one folds.
        snapshotRun("2026-11-30T06:00:00.000Z"),
      ],
      [{ job: "profile-snapshot", at: "2026-12-01T18:05:00.000Z" }]
    )
    expect(log()).toEqual([
      "Today Tue, Dec 1",
      "01:05 | Profile snapshot run | Scheduled",
      "13:00 | Profile snapshot run | Partial | 1 with a list kept",
      "Mon, Nov 30",
      "1 run, nothing new on Mon, Nov 30",
    ])
    await click("Archive")
    expect(container.textContent).toContain(
      "No archive run in the past 30 days."
    )
    await click("Parse")
    expect(container.textContent).toContain("No parse run in the past 30 days.")
    await click("Not complete")
    expect(log()).toEqual([
      "Today Tue, Dec 1",
      "13:00 | Profile snapshot run | Partial | 1 with a list kept",
    ])
  })

  test("folds an earlier day's quiet runs, and opens them in order", async () => {
    const [classification, type, above1, , ...archive] = quietDay("2026-11-30")
    await show([
      ...(classification && type && above1
        ? [classification, type, above1]
        : []),
      parseRun("parse-above-5", "2026-11-30T14:00:00.000Z", {
        monthsParsed: 1,
      }),
      ...archive,
    ])
    const folded = [
      "Mon, Nov 30",
      "21:00 | Above-5% parse run | Complete | Parsed 1 day",
      "5 more, nothing new on Mon, Nov 30",
    ]
    expect(log()).toEqual(folded)
    const fold = button(/^5 more, nothing new/)
    expect(fold.getAttribute("aria-expanded")).toBe("false")
    await act(async () => fold.click())
    expect(fold.getAttribute("aria-expanded")).toBe("true")
    expect(log()).toEqual([
      "Mon, Nov 30",
      "21:00 | Classification parse run | Complete | Nothing new",
      "21:00 | Investor-type parse run | Complete | Nothing new",
      "21:00 | Above-1% parse run | Complete | Nothing new",
      "21:00 | Above-5% parse run | Complete | Parsed 1 day",
      "20:00 | Archive run | Complete | Nothing new",
      "13:00 | Archive run | Complete | Nothing new",
      "5 more, nothing new on Mon, Nov 30",
    ])
    await act(async () => fold.click())
    expect(log()).toEqual(folded)
  })

  test("folds a wholly quiet day to one line", async () => {
    await show([
      ...quietDay("2026-11-30"),
      archiveRun("2026-11-29T06:00:00.000Z"),
    ])
    expect(log()).toEqual([
      "Mon, Nov 30",
      "6 runs, nothing new on Mon, Nov 30",
      "Sun, Nov 29",
      "1 run, nothing new on Sun, Nov 29",
    ])
  })

  test("keeps an earlier day's runs that weren't complete, quiet or not", async () => {
    await show([
      archiveRun("2026-11-30T13:00:00.000Z", {
        outcome: "running",
        finishedAt: null,
      }),
      archiveRun("2026-11-30T06:00:00.000Z", { outcome: "failed" }),
    ])
    expect(log()).toEqual([
      "Mon, Nov 30",
      "20:00 | Archive run | Running | In progress",
      "13:00 | Archive run | Failed | Nothing stored",
    ])
  })

  test("a filter shows every matching run unfolded, past 7 days too", async () => {
    const failed = archiveRun("2026-11-05T06:00:00.000Z", { outcome: "failed" })
    await show([
      ...Array.from({ length: 10 }, (_, day) =>
        quietDay(`2026-11-${30 - day}`)
      ).flat(),
      failed,
    ])
    await click("Archive")
    expect(button("Archive").getAttribute("aria-pressed")).toBe("true")
    expect(container.querySelectorAll("h3")).toHaveLength(11)
    expect(container.querySelectorAll("li")).toHaveLength(21)
    expect(
      container.querySelectorAll(":not(li) > [aria-expanded]")
    ).toHaveLength(0)
    await click("Parse")
    expect(container.querySelectorAll("li")).toHaveLength(40)
    await click("Not complete")
    expect(log()).toEqual([
      "Thu, Nov 5",
      "13:00 | Archive run | Failed | Nothing stored",
    ])
    // Pressing the picked filter keeps it.
    await click("Not complete")
    expect(button("Not complete").getAttribute("aria-pressed")).toBe("true")
  })

  test("an empty filter says so", async () => {
    await show([archiveRun("2026-11-30T06:00:00.000Z")])
    await click("Parse")
    expect(container.textContent).toContain("No parse run in the past 30 days.")
    await click("Not complete")
    expect(container.textContent).toContain(
      "Every run of the past 30 days is complete."
    )
    await show([parseRun("parse-above-1", "2026-11-30T14:00:00.000Z")])
    await click("Archive")
    expect(container.textContent).toContain(
      "No archive run in the past 30 days."
    )
  })

  test("shows 7 days first, then all 30 on request", async () => {
    await show(
      Array.from({ length: 10 }, (_, day) =>
        quietDay(`2026-11-${30 - day}`)
      ).flat()
    )
    expect(container.querySelectorAll("h3")).toHaveLength(7)
    await click("Show all 30 days")
    expect(container.querySelectorAll("h3")).toHaveLength(10)
    expect(container.querySelectorAll("h3")[9]?.textContent).toBe("Sat, Nov 21")
    await click("Show 7 days")
    expect(container.querySelectorAll("h3")).toHaveLength(7)
  })

  test("offers no more days when 7 or fewer have runs", async () => {
    await show(
      Array.from({ length: 7 }, (_, day) =>
        quietDay(`2026-11-${30 - day}`)
      ).flat()
    )
    expect(log()).not.toContain("Show all 30 days")
  })

  test("keeps its filter, open days and days shown when the page reloads its runs", async () => {
    let update = () => {}
    const days = Array.from({ length: 10 }, (_, day) =>
      quietDay(`2026-11-${30 - day}`)
    ).flat()
    runs = days
    const Page = () => {
      const [, set] = useState(0)
      useEffect(() => {
        update = () => set((n) => n + 1)
      }, [])
      return <Log runs={runs} scheduled={[]} now={NOW} />
    }
    await mountAt(root, "/", () => <Page />)
    await click("Show all 30 days")
    await click(/on Sat, Nov 21/)
    runs = [
      archiveRun("2026-12-01T06:00:00.000Z"),
      ...days.map((run) => ({ ...run })),
    ]
    await act(async () => update())
    expect(container.querySelectorAll("h3")).toHaveLength(11)
    // Today's run and the open day's six.
    expect(container.querySelectorAll("li")).toHaveLength(7)
    await click("Archive")
    await act(async () => update())
    expect(button("Archive").getAttribute("aria-pressed")).toBe("true")
    await click("All")
    expect(container.querySelectorAll("li")).toHaveLength(7)
  })

  test("server-renders at most the bound of rows over all its days", async () => {
    const html = await renderAt("/", () => (
      <Log
        runs={["2026-12-01", "2026-11-30", "2026-11-29"].flatMap((date) =>
          Array.from({ length: 150 }, (_, at) =>
            archiveRun(
              new Date(
                Date.parse(`${date}T12:00:00Z`) - at * 1000
              ).toISOString(),
              {
                id: RunId.make(`admin-${date}-${at}`),
                reportsAdded: 1,
              }
            )
          )
        )}
        scheduled={[]}
        now={NOW}
      />
    ))
    expect(html.match(/<li /g)).toHaveLength(ROWS_SHOWN)
  })
})

// The log, and what reloads it with `next`.
const follow = async (
  first: ReadonlyArray<LoggedRun>
): Promise<(next: ReadonlyArray<LoggedRun>) => Promise<void>> => {
  let set = (_: ReadonlyArray<LoggedRun>) => {}
  const Page = () => {
    const [shown, setShown] = useState(first)
    useEffect(() => {
      set = setShown
    }, [])
    return <Log runs={shown} scheduled={[]} now={NOW} />
  }
  await mountAt(root, "/", () => <Page />)
  return (next) => act(async () => set(next))
}

describe("the end of a run", () => {
  const running = archiveRun("2026-12-01T06:00:00.000Z", {
    outcome: "running",
    finishedAt: null,
  })
  const parsing = parseRun("parse-above-5", "2026-12-01T06:00:00.000Z", {
    outcome: "running",
    finishedAt: null,
  })
  const ended = archiveRun(running.startedAt, {
    outcome: "partial",
    reportsAdded: 2,
    notStoredCount: 1,
  })
  const parsed = parseRun("parse-above-5", parsing.startedAt)
  const live = () => {
    const regions = container.querySelectorAll('[role="status"]')
    expect(regions).toHaveLength(1)
    return regions[0]
  }

  test("is announced politely once, and a refresh that ends none is not", async () => {
    const earlier = archiveRun("2026-11-30T06:00:00.000Z", { reportsAdded: 1 })
    const reload = await follow([running, parsing, earlier])
    expect(live()?.textContent).toBe("")
    await reload([{ ...running }, { ...parsing }, earlier])
    expect(live()?.textContent).toBe("")
    await reload([ended, parsing, earlier])
    expect(live()?.textContent).toBe(
      "Archive run ended, partial: Stored 2 reports, 1 not stored."
    )
    const words = live()?.firstElementChild
    await reload([{ ...ended }, { ...parsing }, earlier])
    expect(live()?.firstElementChild).toBe(words)
    await reload([ended, parsed, earlier])
    expect(live()?.textContent).toBe(
      "Above-5% parse run ended, complete: Nothing new."
    )
  })

  test("is announced of every run that ended since, one that started meanwhile too", async () => {
    const reload = await follow([parsing])
    await reload([ended, parsed])
    expect(live()?.textContent).toBe(
      "Archive run ended, partial: Stored 2 reports, 1 not stored. Above-5% parse run ended, complete: Nothing new."
    )
  })

  test("is announced again when it reads as the one before", async () => {
    const reload = await follow([])
    await reload([archiveRun("2026-12-01T06:00:00.000Z")])
    const words = live()?.firstElementChild
    await reload([
      archiveRun("2026-12-01T08:00:00.000Z"),
      archiveRun("2026-12-01T06:00:00.000Z"),
    ])
    expect(live()?.textContent).toBe(
      "Archive run ended, complete: Nothing new."
    )
    expect(live()?.firstElementChild).not.toBe(words)
  })
})

describe("opening a run", () => {
  const AT = "2026-12-01T06:00:00.000Z"
  const partial = archiveRun(AT, {
    outcome: "partial",
    reportsAdded: 1,
    notStoredCount: 1,
  })
  const opened = (
    run: Partial<Extract<OpenedRun, { kind: "archive" }>["run"]["result"]> = {},
    inProgress = false
  ): OpenedRun => ({
    kind: "archive",
    run: {
      result: {
        ...shared(AT),
        finishedAt: "2026-12-01T06:01:12.000Z",
        outcome: "partial",
        reportsAdded: 1,
        newVersions: 0,
        reportsChecked: 147,
        notStored: ["https://www.idx.co.id/Media/lima-persen.xlsx"],
        other: [
          {
            sourceUrl: "https://www.idx.co.id/Media/lain.xlsx",
            description: "Laporan Lainnya",
          },
        ],
        error: null,
        ...run,
      },
      inProgress,
      workflowStatus: null,
    },
    now: NOW,
  })
  const refused = (status: number, error: string, message: string) =>
    Response.json({ error, message }, { status })

  const row = () => button(/Archive run/)
  const detail = () => container.querySelector("section section")
  // Each term of the open run, with its value.
  const terms = () =>
    [...container.querySelectorAll("dt")].map(
      (term) =>
        `${term.textContent}: ${term.nextElementSibling?.textContent ?? ""}`
    )

  test("loads its record by kind and id, and shows it in full", async () => {
    server.open.mockResolvedValue(opened())
    await show([partial])
    expect(row().getAttribute("aria-expanded")).toBe("false")
    expect(server.open).not.toHaveBeenCalled()
    await act(async () => row().click())
    expect(row().getAttribute("aria-expanded")).toBe("true")
    expect(server.open).toHaveBeenCalledExactlyOnceWith({
      data: { kind: "archive", id: partial.id },
    })
    expect(terms()).toEqual([
      `Run: ${partial.id}`,
      "Started by: The schedule",
      "Started: Dec 01, 13:00 WIB",
      "Took: 1 min 12 s",
      "Reports added: 1",
      "New versions: 0",
      "Reports checked: 147",
      "Not stored: 1https://www.idx.co.id/Media/lima-persen.xlsx",
      "Under other: 1Laporan Lainnya https://www.idx.co.id/Media/lain.xlsx",
    ])
    await act(async () => row().click())
    expect(detail()).toBeNull()
  })

  test("shows a parse run's failures, its days for above 5%", async () => {
    const run = parseRun("parse-above-5", AT, {
      trigger: "admin",
      outcome: "partial",
    })
    server.open.mockResolvedValue({
      kind: "parse-above-5",
      run: {
        result: {
          ...shared(AT),
          trigger: "admin",
          outcome: "partial",
          monthsParsed: 2,
          parseFailures: [{ date: "2026-11-30", message: "No header row" }],
          error: null,
        },
        inProgress: false,
        workflowStatus: null,
      },
      now: NOW,
    } satisfies OpenedRun)
    await show([run])
    await act(async () => button(/Above-5% parse run/).click())
    expect(terms().slice(1)).toEqual([
      "Started by: An admin",
      "Started: Dec 01, 13:00 WIB",
      "Took: 0 s",
      "Days parsed: 2",
      "Parse failures: 12026-11-30: No header row",
    ])
  })

  test("shows a profile snapshot run's counts, the companies not read and the lists kept", async () => {
    server.open.mockResolvedValue({
      kind: "profile-snapshot",
      run: {
        result: {
          ...shared(AT),
          outcome: "partial",
          companies: 950,
          changed: 12,
          unchanged: 936,
          failures: [
            { code: StockCode.make("AADI"), message: "IDX answered 500" },
            { code: StockCode.make("BYAN"), message: "IDX answered 500" },
          ],
          kept: [
            {
              code: StockCode.make("EMAS"),
              lists: ["directors", "commissioners"],
            },
          ],
          error: null,
        },
        inProgress: false,
        workflowStatus: null,
      },
      now: NOW,
    } satisfies OpenedRun)
    const run = snapshotRun(AT, { outcome: "partial", failureCount: 2 })
    await show([run])
    await act(async () => button(/Profile snapshot run/).click())
    expect(server.open).toHaveBeenCalledExactlyOnceWith({
      data: { kind: "profile-snapshot", id: run.id },
    })
    expect(terms().slice(3)).toEqual([
      "Took: 0 s",
      "Companies read: 948",
      "Changed: 12",
      "Unchanged: 936",
      "Failed: 2IDX answered 500: AADI, BYAN",
      "Lists kept: 2Directors: EMASCommissioners: EMAS",
    ])
  })

  test("shows what an archive run recorded while it parsed too", async () => {
    server.open.mockResolvedValue(
      opened({
        notStored: [],
        other: [],
        monthsParsed: 3,
        parseFailures: [{ date: "2026-10-30", message: "No header row" }],
      })
    )
    await show([partial])
    await act(async () => row().click())
    expect(terms().slice(-2)).toEqual([
      "Months parsed: 3",
      "Parse failures: 12026-10-30: No header row",
    ])
  })

  test("shows no counts for a run that ended without recording them", async () => {
    server.open.mockResolvedValue(
      opened({
        outcome: "failed",
        finishedAt: null,
        error: "The archive run's Workflow errored.",
      })
    )
    await show([partial])
    await act(async () => row().click())
    expect(terms().slice(3)).toEqual([
      "Took: Not recorded",
      "Counts: Not recorded",
      "Error: The archive run's Workflow errored.",
    ])
  })

  test("says it is loading, then that it couldn't, and tries again with the focus kept", async () => {
    let fail = (_: unknown) => {}
    server.open.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject
        })
    )
    await show([partial])
    await act(async () => row().click())
    expect(detail()?.querySelector('[role="status"]')?.textContent).toBe(
      "Loading the run…"
    )
    await act(async () => fail(new TypeError("Failed to fetch")))
    expect(detail()?.querySelector('[role="alert"]')?.textContent).toBe(
      "Couldn't load the run."
    )
    expect(detail()?.querySelector('[role="status"]')).toBeNull()
    server.open.mockResolvedValueOnce(opened())
    button("Try again").focus()
    await click("Try again")
    expect(detail()?.querySelector('[role="alert"]')).toBeNull()
    expect(terms()).toContain("Reports checked: 147")
    expect(document.activeElement).toBe(detail())
  })

  test("says a conflict as the server words it", async () => {
    server.open.mockRejectedValue(
      refused(409, "Conflict", "This archive's runs are still being copied.")
    )
    await show([partial])
    await act(async () => row().click())
    expect(detail()?.querySelector('[role="alert"]')?.textContent).toBe(
      "This archive's runs are still being copied."
    )
  })

  test("says a run is gone, with nothing to try again", async () => {
    server.open.mockRejectedValue(refused(404, "NotFound", "Gone."))
    await show([partial])
    await act(async () => row().click())
    expect(detail()?.textContent).toBe("This run is no longer recorded.")
  })

  test("a run's open state is its kind's, though another kind shares its id", async () => {
    server.open.mockResolvedValue(opened())
    await show([
      parseRun("parse-above-1", AT, { monthsParsed: 1 }),
      archiveRun(AT, { reportsAdded: 1 }),
    ])
    await act(async () => row().click())
    expect(button(/Above-1%/).getAttribute("aria-expanded")).toBe("false")
  })

  test("stays open over a filter, its day's fold and the page's reload, and loads again once it ends", async () => {
    let update = () => {}
    const running = archiveRun("2026-11-30T06:00:00.000Z", {
      outcome: "running",
      finishedAt: null,
    })
    const quiet = parseRun("parse-above-1", "2026-11-30T05:00:00.000Z")
    runs = [running, quiet]
    server.open.mockResolvedValue(
      opened({ outcome: "running", finishedAt: null })
    )
    const Page = () => {
      const [, set] = useState(0)
      useEffect(() => {
        update = () => set((n) => n + 1)
      }, [])
      return <Log runs={runs} scheduled={[]} now={NOW} />
    }
    await mountAt(root, "/", () => <Page />)
    await act(async () => row().click())
    expect(terms()).toContain("Counts: Recorded when it ends")
    await click(/nothing new on/)
    expect(detail()).not.toBeNull()
    await click("Not complete")
    expect(detail()).not.toBeNull()
    await click("Parse")
    await click("All")
    expect(detail()).not.toBeNull()

    // A reload that changes nothing of the run loads nothing.
    server.open.mockClear()
    runs = [{ ...running }, quiet]
    await act(async () => update())
    expect(server.open).not.toHaveBeenCalled()
    // Until it loads again, the record read before stays.
    let answer = (_: unknown) => {}
    server.open.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve
        })
    )
    runs = [{ ...running, outcome: "complete", finishedAt: AT }, quiet]
    await act(async () => update())
    expect(server.open).toHaveBeenCalledOnce()
    expect(terms()).toContain("Counts: Recorded when it ends")
    await act(async () => answer(opened({ outcome: "complete" })))
    expect(terms()).toContain("Reports checked: 147")
  })

  describe("in progress", () => {
    const running = archiveRun(AT, { outcome: "running", finishedAt: null })
    const ended = archiveRun(AT)
    const still = (now: string) => ({
      ...opened({ outcome: "running", finishedAt: null }, true),
      now,
    })
    // Just past the 5 seconds, as a load takes some of the time itself.
    const INTERVAL = 5_100
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })
    const openRunning = async () => {
      server.open.mockResolvedValueOnce(still("2026-12-01T06:00:10.000Z"))
      const reload = await follow([running])
      await act(async () => row().click())
      await pass(0)
      expect(terms()).toContain("Took: Running for 10 s")
      return reload
    }

    test("updates every 5 seconds, then shows its result and rests", async () => {
      const reload = await openRunning()
      server.open.mockResolvedValueOnce(still("2026-12-01T06:00:15.000Z"))
      await pass(INTERVAL)
      expect(terms()).toContain("Took: Running for 15 s")
      server.open.mockResolvedValue(opened({ outcome: "complete" }))
      await reload([ended])
      await pass(0)
      expect(terms()).toContain("Reports checked: 147")
      server.open.mockClear()
      await pass(60_000)
      expect(server.open).not.toHaveBeenCalled()
    })

    test("keeps its record quietly when an update fails, and tries again", async () => {
      await openRunning()
      server.open.mockRejectedValueOnce(new TypeError("Failed to fetch"))
      await pass(INTERVAL)
      expect(terms()).toContain("Took: Running for 10 s")
      expect(detail()?.querySelector('[role="alert"]')).toBeNull()
      server.open.mockResolvedValueOnce(still("2026-12-01T06:00:20.000Z"))
      await pass(INTERVAL)
      expect(terms()).toContain("Took: Running for 20 s")
    })

    test("gives up on an end that is never recorded", async () => {
      await openRunning()
      server.open.mockClear()
      // As a run whose Workflow completed without rewriting its record.
      server.open.mockResolvedValue(
        opened({ outcome: "running", finishedAt: null })
      )
      for (let i = 0; i < 10; i++) await pass(INTERVAL)
      // The read that says it ended, then those that await its record.
      expect(server.open).toHaveBeenCalledTimes(4)
    })

    test("a failed update isn't one its end was awaited by", async () => {
      server.open.mockResolvedValueOnce(
        opened({ outcome: "running", finishedAt: null })
      )
      await follow([running])
      await act(async () => row().click())
      server.open.mockRejectedValue(new TypeError("Failed to fetch"))
      for (let i = 0; i < 4; i++) await pass(INTERVAL)
      server.open.mockResolvedValue(opened({ outcome: "complete" }))
      await pass(INTERVAL)
      expect(terms()).toContain("Reports checked: 147")
    })

    test("says its result couldn't load, and tries again by itself with the focus kept", async () => {
      const reload = await openRunning()
      server.open.mockRejectedValueOnce(new TypeError("Failed to fetch"))
      await reload([ended])
      await pass(0)
      expect(detail()?.querySelector('[role="alert"]')?.textContent).toBe(
        "Couldn't load the run."
      )
      expect(terms()).toContain("Took: Running for 10 s")
      button("Try again").focus()
      server.open.mockResolvedValue(opened({ outcome: "complete" }))
      await pass(INTERVAL)
      expect(detail()?.querySelector('[role="alert"]')).toBeNull()
      expect(terms()).toContain("Reports checked: 147")
      expect(document.activeElement).toBe(detail())
    })

    test("stays under the filter it ended out of, until the filter changes", async () => {
      server.open.mockResolvedValue(opened())
      const reload = await follow([running])
      await click("Not complete")
      await act(async () => row().click())
      await reload([ended])
      await pass(0)
      expect(detail()).not.toBeNull()
      await click("All")
      expect(detail()).not.toBeNull()
      await click("Not complete")
      expect(detail()).toBeNull()
    })

    test("opened under another filter, it stays under the one it ends out of", async () => {
      server.open.mockResolvedValue(opened())
      const reload = await follow([running])
      await act(async () => row().click())
      await click("Not complete")
      await reload([ended])
      expect(detail()).not.toBeNull()
      // Closing it keeps its row, which has the focus.
      await act(async () => row().click())
      expect(row().getAttribute("aria-expanded")).toBe("false")
    })

    test("stays out of its earlier day's quiet runs", async () => {
      server.open.mockResolvedValue(opened())
      const startedAt = "2026-11-30T16:59:00.000Z"
      const reload = await follow([
        archiveRun(startedAt, { outcome: "running", finishedAt: null }),
        archiveRun("2026-11-30T06:00:00.000Z"),
      ])
      await act(async () => row().click())
      await reload([
        archiveRun(startedAt),
        archiveRun("2026-11-30T06:00:00.000Z"),
      ])
      expect(detail()).not.toBeNull()
      expect(log().at(-1)).toBe("1 more, nothing new on Mon, Nov 30")
    })
  })
})
