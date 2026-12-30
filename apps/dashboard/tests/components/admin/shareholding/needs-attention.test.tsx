// @vitest-environment happy-dom
import { StockCode } from "@workspace/relay"
import { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { NeedsAttention } from "@/components/admin/shareholding/needs-attention"
import {
  SectorRunAction,
  useSectorRun,
} from "@/components/admin/shareholding/sector-run"
import { RunId } from "@/server/archive/run"
import type { ParseRunResult } from "@/server/holdings/parse-run-result"
import type { ProfileSnapshotResult } from "@/server/profile-snapshots/run-result"
import type { Attention } from "@/server/shareholding/archive-status"
import type { LoggedRun } from "@/server/shareholding/logged-runs"
import type { ArchiveRunResult } from "@/server/shareholding/run-result"

import { mountAt } from "../../../support/render-at.tsx"

// The server functions, which a browser calls over HTTP.
const { started, start, sectors } = vi.hoisted(() => {
  const jobs: Array<string> = []
  return {
    started: jobs,
    start: (job: string) => () => {
      jobs.push(job)
      return Promise.resolve({ id: `admin-${job}` })
    },
    sectors: { end: () => {} },
  }
})
vi.mock("@/server/admin/shareholding.functions", () => ({
  runArchiveNowFn: start("archive"),
  parseAbove1NowFn: start("above-1"),
  parseAbove5NowFn: start("above-5"),
  parseInvestorTypeNowFn: start("investor-type"),
  parseClassificationNowFn: start("investor-classification"),
}))
vi.mock("@/server/admin/profile-snapshots.functions", () => ({
  runProfileSnapshotNowFn: start("profile-snapshot"),
}))
vi.mock("@/server/admin/sectors.functions", () => ({
  runSectorSyncNowFn: () =>
    new Promise((resolve) => {
      sectors.end = () => resolve({ _tag: "Failed", message: "IDX is down" })
    }),
}))

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const ARCHIVE_RUN: ArchiveRunResult = {
  id: RunId.make("cron-2026-11-14T13"),
  trigger: "cron",
  startedAt: "2026-11-14T13:00:00.000Z",
  finishedAt: "2026-11-14T13:01:12.000Z",
  outcome: "partial",
  reportsAdded: 0,
  newVersions: 0,
  reportsChecked: 147,
  notStored: [],
  other: [],
  error: null,
}
const PARSE_RUN: ParseRunResult = {
  id: RunId.make("cron-2026-11-14"),
  trigger: "cron",
  startedAt: "2026-11-14T14:00:00.000Z",
  finishedAt: "2026-11-14T14:01:00.000Z",
  outcome: "partial",
  monthsParsed: 0,
  parseFailures: [],
  error: null,
}
const SNAPSHOT: ProfileSnapshotResult = {
  id: RunId.make("cron-2026-11-13"),
  trigger: "cron",
  startedAt: "2026-11-13T18:05:00.000Z",
  finishedAt: "2026-11-13T18:22:30.000Z",
  outcome: "partial",
  companies: 950,
  changed: 12,
  unchanged: 938,
  failures: [],
  kept: [],
  error: null,
}

let root: Root
let container: HTMLElement
beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

// The list, and a button that gives it `then`, and then the log `runs`, as
// reloads of the page's data do.
const show = (
  attention: ReadonlyArray<Attention>,
  then: ReadonlyArray<Attention> = [],
  runs: ReadonlyArray<LoggedRun> = []
) => {
  function Page() {
    const [shown, setShown] = useState(attention)
    const [logged, setLogged] = useState<ReadonlyArray<LoggedRun>>([])
    return (
      <>
        <button
          type="button"
          onClick={() => (shown === then ? setLogged(runs) : setShown(then))}
        >
          Reload
        </button>
        <NeedsAttention
          attention={shown}
          runs={logged}
          sectorRun={useSectorRun(shown)}
        />
      </>
    )
  }
  return mountAt(root, "/", () => <Page />)
}

const items = () => [
  ...container.querySelectorAll<HTMLElement>("section > ul > li"),
]
const item = (index = 0) => {
  const found = items()[index]
  if (found === undefined) throw new Error(`no item ${index}`)
  return found
}
const words = (element: Element | null | undefined) =>
  element?.textContent?.replace(/\s+/g, " ").trim()
const title = (index = 0) => words(item(index).querySelector("h3"))
const meta = (index = 0) => words(item(index).querySelector("p"))
const rows = (label: string, index = 0) =>
  [...item(index).querySelectorAll(`[aria-label="${label}"] li`)].map(words)
const actions = (index = 0) => [...item(index).querySelectorAll("button")]
const alert = (index = 0) => item(index).querySelector('[role="alert"]')
const button = (name: string) =>
  [...container.querySelectorAll("button")].find(
    (each) => each.textContent === name
  )
// Disabled, but still focusable.
const disabled = (target: Element | null | undefined) =>
  target?.getAttribute("aria-disabled") === "true"
const press = (target: HTMLElement | undefined) =>
  act(async () => target?.click())

const archiveRun = (
  run: Partial<ArchiveRunResult>,
  rerunning = false
): Attention => ({
  _tag: "ArchiveRun",
  run: { ...ARCHIVE_RUN, ...run },
  rerunning,
})
const parseRun = (
  run: Partial<ParseRunResult>,
  kind: "above-1" | "above-5" = "above-1",
  rerunning = false
): Attention => ({
  _tag: "ParseRun",
  kind,
  run: { ...PARSE_RUN, ...run },
  rerunning,
})

const snapshotRun = (
  run: Partial<ProfileSnapshotResult>,
  rerunning = false
): Attention => ({
  _tag: "ProfileSnapshot",
  run: { ...SNAPSHOT, ...run },
  rerunning,
})

const SECTORS_FAILED: Attention = {
  _tag: "Sectors",
  run: { _tag: "Failed", message: "IDX answered 503" },
  ranAt: "2026-11-17T15:00:00.000Z",
}

const urls = (n: number) =>
  Array.from({ length: n }, (_, i) => `https://www.idx.co.id/Media/${i}.xlsx`)

test("shows nothing when nothing needs attention", async () => {
  await show([])
  expect(container.querySelector("section")).toBeNull()
})

describe("the archive run's item", () => {
  test("of a partial run lists each URL not stored and what follows", async () => {
    await show([archiveRun({ notStored: urls(1) })])
    expect(title()).toBe("1 report could not be stored")
    expect(meta()).toBe(
      "Archive run, Nov 14, 20:00 WIB. The next run retries it."
    )
    expect(rows("Not stored")).toEqual(urls(1))
    expect(alert()).toBeNull()
  })

  test("counts several, and folds a long list whole", async () => {
    await show([archiveRun({ notStored: urls(7) })])
    expect(title()).toBe("7 reports could not be stored")
    expect(meta()).toContain("The next run retries them.")
    expect(rows("Not stored")).toEqual(urls(5))
    await press(button("Show all 7"))
    expect(rows("Not stored")).toEqual(urls(7))
    await press(button("Show the first 5"))
    expect(rows("Not stored")).toEqual(urls(5))
  })

  test("of a failed run says its error, and keeps what it couldn't store", async () => {
    await show([
      archiveRun({
        outcome: "failed",
        error: "IDX answered 403",
        notStored: urls(1),
      }),
    ])
    expect(title()).toBe("The archive run failed")
    expect(meta()).toBe(
      "Archive run, Nov 14, 20:00 WIB. The next run will try again."
    )
    expect(alert()).toBeNull()
    expect(words(item())).toContain("IDX answered 403")
    expect(rows("Not stored")).toEqual(urls(1))
  })

  test("says a failed run recorded no error", async () => {
    await show([archiveRun({ outcome: "failed" })])
    expect(alert()).toBeNull()
    expect(words(item())).toContain("No error was recorded.")
  })

  test("shows no parse failure of a run recorded while archive runs parsed", async () => {
    await show([
      archiveRun({
        monthsParsed: 2,
        parseFailures: [{ date: "2026-05-29", message: "No stocks" }],
      }),
    ])
    expect(title()).toBe("The archive run was partial")
    expect(words(item())).not.toContain("parsed")
  })
})

test("reports of an unknown kind list each description and URL, with no action", async () => {
  await show([
    {
      _tag: "UnknownKind",
      startedAt: ARCHIVE_RUN.startedAt,
      reports: [
        {
          sourceUrl: "https://www.idx.co.id/Media/b.xlsx",
          description: "Laporan Lainnya",
        },
      ],
    },
  ])
  expect(title()).toBe("IDX listed 1 report of an unknown kind")
  expect(meta()).toBe(
    "Archive run, Nov 14, 20:00 WIB. Archived under other. It needs a code change before it is parsed."
  )
  expect(rows("Archived under other")).toEqual([
    "Laporan Lainnya https://www.idx.co.id/Media/b.xlsx",
  ])
  expect(actions()).toEqual([])
})

describe("a parse run's item", () => {
  test("of a partial run lists each month it couldn't parse and why", async () => {
    await show([
      parseRun({
        parseFailures: [
          { date: "2026-05-29", message: "No stocks" },
          { date: "2026-10-30", message: "Header row 4 has no TOTAL" },
        ],
      }),
    ])
    expect(title()).toBe("Holders above 1%: 2 months could not be parsed")
    expect(meta()).toBe(
      "Parse run, Nov 14, 21:00 WIB. The months keep their earlier parsed holdings. A report the parser rejected waits for Parse now, or for a new version of it or of the parser; the next run retries the rest."
    )
    expect(rows("Parse failures")).toEqual([
      "2026-05-29: No stocks",
      "2026-10-30: Header row 4 has no TOTAL",
    ])
  })

  test("counts a daily kind's days", async () => {
    await show([
      parseRun(
        { parseFailures: [{ date: "2026-11-11", message: "No sheet" }] },
        "above-5"
      ),
    ])
    expect(title()).toBe("Holders above 5%: 1 day could not be parsed")
    expect(meta()).toContain("The day keeps its earlier parsed holdings.")
  })

  test("of a failed run says its error, and keeps its parse failures", async () => {
    await show([
      parseRun({
        outcome: "failed",
        error: "ArchiveDb is down",
        parseFailures: [{ date: "2026-05-29", message: "No stocks" }],
      }),
    ])
    expect(title()).toBe("Holders above 1%: the parse run failed")
    expect(alert()).toBeNull()
    expect(words(item())).toContain("ArchiveDb is down")
    expect(words(item())).toContain(
      "1 month could not be parsed. The month keeps its earlier parsed holdings."
    )
    expect(rows("Parse failures")).toEqual(["2026-05-29: No stocks"])
  })
})

describe("the profile snapshot run's item", () => {
  const code = (text: string) => StockCode.make(text)

  test("of a partial run lists each failure's reason with its companies, and each kept list", async () => {
    await show([
      snapshotRun({
        failures: [
          { code: code("AADI"), message: "IDX answered 500" },
          { code: code("BBCA"), message: "IDX couldn't be reached" },
          { code: code("BYAN"), message: "IDX answered 500" },
        ],
        kept: [
          { code: code("EMAS"), lists: ["directors", "subsidiaries"] },
          { code: code("TLKM"), lists: ["directors"] },
        ],
      }),
    ])
    expect(title()).toBe("3 companies could not be read")
    expect(meta()).toBe(
      "Profile snapshot run, Nov 14, 01:05 WIB. They keep their last copies; the next run reads them again."
    )
    expect(rows("Companies not read")).toEqual([
      "IDX answered 500: AADI, BYAN",
      "IDX couldn't be reached: BBCA",
    ])
    expect(words(item())).toContain(
      "2 companies had a list come back empty. The last copy, which had rows, is kept."
    )
    expect(rows("Lists kept")).toEqual([
      "Directors: EMAS, TLKM",
      "Subsidiaries: EMAS",
    ])
  })

  test("says it in the singular for one", async () => {
    await show([
      snapshotRun({
        failures: [{ code: code("AADI"), message: "IDX answered 500" }],
        kept: [{ code: code("EMAS"), lists: ["directors"] }],
      }),
    ])
    expect(title()).toBe("1 company could not be read")
    expect(meta()).toContain(
      "It keeps its last copy; the next run reads it again."
    )
    expect(words(item())).toContain("1 company had a list come back empty.")
  })

  test("of a run that only kept lists says so", async () => {
    await show([
      snapshotRun({ kept: [{ code: code("EMAS"), lists: ["listing"] }] }),
    ])
    expect(title()).toBe("1 company had a list come back empty")
    expect(meta()).toBe(
      "Profile snapshot run, Nov 14, 01:05 WIB. The last copy, which had rows, is kept."
    )
    expect(rows("Lists kept")).toEqual(["Listing: EMAS"])
    expect(rows("Companies not read")).toEqual([])
  })

  test("of a failed run says why it ended, and what it left", async () => {
    await show([
      snapshotRun({
        outcome: "failed",
        error: "Refused at AADI: IDX answered 403",
        failures: [{ code: code("AACG"), message: "IDX answered 500" }],
        kept: [{ code: code("AALI"), lists: ["directors"] }],
      }),
    ])
    expect(title()).toBe("The profile snapshot run failed")
    expect(meta()).toContain("The next run will try again.")
    expect(words(item())).toContain("Refused at AADI: IDX answered 403")
    expect(words(item())).toContain("1 company could not be read.")
    expect(rows("Companies not read")).toEqual(["IDX answered 500: AACG"])
    expect(words(item())).toContain("1 company had a list come back empty.")
    expect(rows("Lists kept")).toEqual(["Directors: AALI"])
  })

  test("starts a run, and none while one is in progress", async () => {
    started.length = 0
    await show([snapshotRun({}), snapshotRun({}, true)])
    expect(disabled(actions(1)[0])).toBe(true)
    expect(words(item(1))).toContain("A run is in progress")
    await press(actions(0)[0])
    await vi.waitFor(() => expect(started).toEqual(["profile-snapshot"]))
  })

  test("of a missed run says so, with Run now", async () => {
    await show([
      {
        _tag: "MissedRun",
        job: "profile-snapshot",
        at: "2026-11-20T18:05:00.000Z",
        next: "2026-11-27T18:05:00.000Z",
      },
    ])
    expect(title()).toBe("The scheduled profile snapshot run didn't start")
    expect(meta()).toBe(
      "Due Nov 21, 01:05 WIB, and none since. The next is due Nov 28, 01:05 WIB."
    )
    expect(words(actions(0)[0])).toBe("Run now Profile snapshots")
  })

  test("shows every company of the longest lists in few elements", async () => {
    // MAX_PROFILES (server/sectors/sync.ts), which this browser test can't
    // import.
    const codes = Array.from({ length: 5_000 }, (_, i) =>
      code(
        [17576, 676, 26, 1]
          .map((place) =>
            String.fromCharCode(65 + (Math.floor(i / place) % 26))
          )
          .join("")
      )
    )
    const last = codes.at(-1) ?? ""
    await show([
      snapshotRun({
        failures: codes.map((of) => ({
          code: of,
          message: "IDX answered 500",
        })),
        kept: codes.map((of) => ({ code: of, lists: ["directors"] })),
      }),
    ])
    expect(item().querySelectorAll("li")).toHaveLength(2)
    expect(words(item())?.split(last)).toHaveLength(3)
    expect(words(item())).toContain("and 4,950 more")
  })
})

describe("the sector run's item", () => {
  const ran = (run: Extract<Attention, { _tag: "Sectors" }>["run"]) =>
    show([{ _tag: "Sectors", run, ranAt: "2026-11-17T15:00:00.000Z" }])

  test("says why it kept the old table", async () => {
    await ran({ _tag: "Kept", reason: "Only 12 of 957 profiles decoded." })
    expect(title()).toBe("The sector run kept the old table")
    expect(meta()).toBe(
      "Sectors, Nov 17, 22:00 WIB. The next run will try again."
    )
    expect(words(item())).toContain("Only 12 of 957 profiles decoded.")
    expect(alert()).toBeNull()
  })

  test("says why it failed, with an outlined Run now", async () => {
    await ran({ _tag: "Failed", message: "IDX answered 503" })
    expect(title()).toBe("The sector run failed")
    expect(alert()).toBeNull()
    expect(words(item())).toContain("IDX answered 503")
    expect(actions().map(words)).toEqual(["Run now Sectors"])
    expect(actions()[0]?.className).toContain("border-strong")
  })
})

test("each action is its job's, outlined, and disabled while a rerun is in progress", async () => {
  await show([
    archiveRun({ notStored: urls(1) }),
    archiveRun({ outcome: "failed" }, true),
    parseRun({ outcome: "failed" }, "above-5"),
    parseRun({ outcome: "failed" }, "above-1", true),
  ])
  expect(items().map((_, i) => actions(i).map(words))).toEqual([
    ["Run now Archive run"],
    ["Run now Archive run"],
    ["Parse now Holders above 5%"],
    ["Parse now Holders above 1%"],
  ])
  for (const i of [0, 1, 2, 3])
    expect(actions(i)[0]?.className).toContain("border-strong")
  expect(
    items().map(
      (_, i) => actions(i)[0]?.getAttribute("aria-disabled") === "true"
    )
  ).toEqual([false, true, false, true])
  expect(
    items().map((each) => words(each)?.includes("A run is in progress"))
  ).toEqual([false, true, false, true])
})

test("an action starts its own job", async () => {
  started.length = 0
  await show([
    archiveRun({ outcome: "failed" }),
    parseRun({ outcome: "failed" }, "above-5"),
  ])
  await press(actions(0)[0])
  await vi.waitFor(() =>
    expect(words(item(0))).toContain("Started admin-archive.")
  )
  await press(actions(1)[0])
  await vi.waitFor(() =>
    expect(words(item(1))).toContain("Started admin-above-5.")
  )
  expect(started).toEqual(["archive", "above-5"])
})

describe("a kind's late reports", () => {
  const late = (dates: ReadonlyArray<string>): Attention => ({
    _tag: "LateReports",
    kind: "above-5",
    reports: dates.map((date) => ({
      date,
      deadline: "2026-11-17T13:00:00.000Z",
    })),
  })

  test("are one item with each date and deadline, and no action", async () => {
    await show([late(["2026-11-13", "2026-11-12"])])
    expect(title()).toBe("Holders above 5%: 2 late reports")
    expect(meta()).toBe(
      "The archive doesn't hold them. IDX may not have published them."
    )
    expect(rows("Late reports")).toEqual([
      "2026-11-13: due Nov 17, 20:00 WIB",
      "2026-11-12: due Nov 17, 20:00 WIB",
    ])
    expect(actions()).toEqual([])
    expect(alert()).toBeNull()
  })

  test("of one date say so, and a long list folds", async () => {
    await show(
      [late(["2026-11-13"])],
      [late(Array.from({ length: 8 }, (_, i) => `2026-10-0${i + 1}`))]
    )
    expect(title()).toBe("Holders above 5%: 1 late report")
    expect(meta()).toBe(
      "The archive doesn't hold it. IDX may not have published it."
    )
    await press(button("Reload"))
    expect(rows("Late reports")).toHaveLength(5)
    expect(actions().map(words)).toEqual(["Show all 8"])
  })
})

describe("a missed run's item", () => {
  const missed = (
    job: Extract<Attention, { _tag: "MissedRun" }>["job"]
  ): Attention => ({
    _tag: "MissedRun",
    job,
    at: "2026-11-14T13:00:00.000Z",
    next: "2026-11-15T06:00:00.000Z",
  })

  test("says what was due and when the next is, with its job's action", async () => {
    await show([missed("archive"), missed("above-5"), missed("sectors")])
    expect(items().map((_, i) => title(i))).toEqual([
      "The scheduled archive run didn't start",
      "Holders above 5%: the scheduled parse run didn't start",
      "The scheduled sector run wasn't recorded",
    ])
    expect(meta()).toBe(
      "Due Nov 14, 20:00 WIB, and none since. The next is due Nov 15, 13:00 WIB."
    )
    expect(items().map((_, i) => actions(i).map(words))).toEqual([
      ["Run now Archive run"],
      ["Parse now Holders above 5%"],
      ["Run now Sectors"],
    ])
    for (const i of [0, 1, 2]) {
      expect(actions(i)[0]?.className).toContain("border-strong")
      expect(actions(i)[0]?.disabled).toBe(false)
      expect(alert(i)).toBeNull()
    }
  })

  test("starts its own job", async () => {
    started.length = 0
    await show([missed("archive"), missed("above-1")])
    await press(actions(0)[0])
    await press(actions(1)[0])
    await vi.waitFor(() => expect(started).toEqual(["archive", "above-1"]))
  })

  test("says what started once its item is gone, and not before", async () => {
    await show([missed("archive"), missed("above-1")], [missed("above-1")])
    const status = () =>
      container.querySelector('section + [role="status"]') ?? undefined
    const region = status()
    expect(words(region)).toBe("")
    await press(actions(0)[0])
    await vi.waitFor(() =>
      expect(words(item(0))).toContain("Started admin-archive.")
    )
    expect(words(region)).toBe("")
    await press(button("Reload"))
    expect(items()).toHaveLength(1)
    // The same element, or a screen reader says nothing.
    expect(status()).toBe(region)
    expect(words(region)).toBe("Archive run: started admin-archive.")
  })

  test("says no more that a run started once it ends, as the day log says", async () => {
    const run = (
      kind: Exclude<LoggedRun["kind"], "archive" | "profile-snapshot">,
      id: string,
      outcome: LoggedRun["outcome"]
    ): LoggedRun => ({
      ...PARSE_RUN,
      kind,
      id: RunId.make(id),
      outcome,
      parseFailureCount: 0,
    })
    for (const [logged, says] of [
      // Another kind's run can have its id, and another run of its kind end.
      [
        [
          run("parse-above-1", "admin-above-1", "running"),
          run("parse-above-5", "admin-above-1", "complete"),
          run("parse-above-1", "cron-2026-11-14", "complete"),
        ],
        "Holders above 1%: started admin-above-1.",
      ],
      [[run("parse-above-1", "admin-above-1", "complete")], ""],
      [[run("parse-above-1", "admin-above-1", "failed")], ""],
    ] as const) {
      await show([missed("above-1")], [], logged)
      await press(actions(0)[0])
      await vi.waitFor(() => expect(words(item(0))).toContain("Started"))
      await press(button("Reload"))
      await press(button("Reload"))
      expect(words(container.querySelector('p[role="status"]'))).toBe(says)
      await act(async () => root.unmount())
      root = createRoot(container)
    }
  })

  test("says a sector run's outcome in the item pressed, then in the row once it is gone", async () => {
    function Page() {
      const [listed, setListed] = useState<ReadonlyArray<Attention>>([
        SECTORS_FAILED,
        missed("archive"),
        missed("sectors"),
      ])
      const sectorRun = useSectorRun(listed)
      return (
        <>
          <button type="button" onClick={() => setListed(listed.slice(0, 2))}>
            Reload
          </button>
          <NeedsAttention attention={listed} runs={[]} sectorRun={sectorRun} />
          <div id="row">
            <SectorRunAction sectorRun={sectorRun} place="row" />
          </div>
        </>
      )
    }
    await mountAt(root, "/", () => <Page />)
    await press(actions(2)[0])
    expect(disabled(actions(0)[0])).toBe(true)
    await act(async () => sectors.end())
    await vi.waitFor(() => expect(words(item(2))).toContain("IDX is down"))
    expect(words(item(0))).not.toContain("IDX is down")
    await press(button("Reload"))
    expect(words(item(0))).not.toContain("IDX is down")
    expect(words(container.querySelector("#row"))).toContain("IDX is down")
  })
})

test("a sector run pressed in the item disables it in both places, and says its outcome once", async () => {
  function Page() {
    const sectorRun = useSectorRun([SECTORS_FAILED])
    return (
      <>
        <NeedsAttention
          attention={[SECTORS_FAILED]}
          runs={[]}
          sectorRun={sectorRun}
        />
        <div id="row">
          <SectorRunAction sectorRun={sectorRun} place="row" />
        </div>
      </>
    )
  }
  await mountAt(root, "/", () => <Page />)
  const row = () => container.querySelector<HTMLElement>("#row")
  await press(actions()[0])
  expect(disabled(actions()[0])).toBe(true)
  expect(disabled(row()?.querySelector("button"))).toBe(true)
  expect(words(row())).toContain("A run is in progress")
  await act(async () => sectors.end())
  await vi.waitFor(() => expect(words(item())).toContain("IDX is down"))
  expect(words(row())).not.toContain("IDX is down")
  expect(disabled(actions()[0])).toBe(false)
})

test("an opened list survives a reload of the page's data", async () => {
  const before = archiveRun({ notStored: urls(7) })
  await show(
    [before],
    [archiveRun({ notStored: urls(7) }, true), parseRun({ outcome: "failed" })]
  )
  await press(button("Show all 7"))
  await press(button("Reload"))
  expect(items()).toHaveLength(2)
  expect(rows("Not stored")).toEqual(urls(7))
})
