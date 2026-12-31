// @vitest-environment happy-dom
import { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { KseiNeedsAttention } from "@/components/admin/ksei/needs-attention"
import { RunId } from "@/server/archive/run"
import type { ParseRunResult } from "@/server/holdings/parse-run-result"
import type { KseiAttention } from "@/server/ksei/archive-status"
import type { KseiLoggedRun } from "@/server/ksei/logged-runs"
import type { DeepFinds, KseiRunResult } from "@/server/ksei/run-result"

import { mountAt } from "../../../support/render-at.tsx"

// The server functions, which a browser calls over HTTP.
const { started, start } = vi.hoisted(() => {
  const jobs: Array<string> = []
  return {
    started: jobs,
    start: (job: string) => () => {
      jobs.push(job)
      return Promise.resolve({ id: `${job}-1` })
    },
  }
})
vi.mock("@/server/admin/ksei.functions", () => ({
  runKseiNowFn: start("admin"),
  deepBackfillKseiFn: start("deep"),
  parseKseiNowFn: start("parse"),
}))

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const ARCHIVE_RUN: KseiRunResult = {
  id: RunId.make("cron-2026-12-01"),
  trigger: "cron",
  startedAt: "2026-12-01T03:00:00.000Z",
  finishedAt: "2026-12-01T03:01:12.000Z",
  outcome: "partial",
  reportsAdded: 0,
  newVersions: 0,
  reportsChecked: 72,
  md5Mismatches: [],
  listingFailures: [],
  notStored: [],
  error: null,
  deep: null,
}
const PARSE_RUN: ParseRunResult = {
  id: RunId.make("cron-2026-12-01"),
  trigger: "cron",
  startedAt: "2026-12-01T04:00:00.000Z",
  finishedAt: "2026-12-01T04:01:00.000Z",
  outcome: "partial",
  monthsParsed: 0,
  parseFailures: [],
  error: null,
}

let root: Root
let container: HTMLElement
beforeEach(() => {
  started.length = 0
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
  attention: ReadonlyArray<KseiAttention>,
  then: ReadonlyArray<KseiAttention> = [],
  runs: ReadonlyArray<KseiLoggedRun> = []
) => {
  function Page() {
    const [shown, setShown] = useState(attention)
    const [logged, setLogged] = useState<ReadonlyArray<KseiLoggedRun>>([])
    return (
      <>
        <button
          type="button"
          onClick={() => (shown === then ? setLogged(runs) : setShown(then))}
        >
          Reload
        </button>
        <KseiNeedsAttention attention={shown} runs={logged} />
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
const rows = (label: string) =>
  [...item().querySelectorAll(`[aria-label="${label}"] li`)].map(words)
const actions = (index = 0) => [...item(index).querySelectorAll("button")]
const button = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (each) => each.textContent === name
  )
const press = (target: HTMLElement | undefined) =>
  act(async () => target?.click())

const archiveRun = (
  run: Partial<KseiRunResult>,
  rerunning = false
): KseiAttention => ({
  _tag: "ArchiveRun",
  run: { ...ARCHIVE_RUN, ...run },
  rerunning,
})
const deepBackfill = (
  finds: Partial<DeepFinds>,
  run: Partial<KseiRunResult> = {},
  rerunning = false
) =>
  archiveRun(
    {
      trigger: "deep",
      deep: {
        foundFromSeed: [],
        foundByProbing: [],
        monthsNotFound: {
          "securities-statistics": [],
          "securities-holdings": [],
        },
        probeFailures: [],
        ...finds,
      },
      ...run,
    },
    rerunning
  )
const parseRun = (
  run: Partial<ParseRunResult>,
  rerunning = false
): KseiAttention => ({
  _tag: "ParseRun",
  run: { ...PARSE_RUN, ...run },
  rerunning,
})

const files = (n: number) =>
  Array.from({ length: n }, (_, i) => `StatisEfek202${i}1130.txt.zip`)

test("shows nothing when nothing needs attention", async () => {
  await show([])
  expect(container.querySelector("section")).toBeNull()
})

describe("the archive run's item", () => {
  test("lists each file not stored and listing not read, and what follows", async () => {
    await show([
      archiveRun({
        notStored: files(1),
        listingFailures: [
          { kind: "securities-holdings", message: "KSEI answered 405" },
        ],
      }),
    ])
    expect(title()).toBe("The archive run was partial")
    expect(meta()).toBe("Archive run, Dec 01, 10:00 WIB.")
    expect(words(item())).toContain(
      "1 listing could not be read. The run skipped its reports; the next run reads it again."
    )
    expect(rows("Listings not read")).toEqual([
      "Securities holdings: KSEI answered 405",
    ])
    expect(words(item())).toContain(
      "1 report could not be stored. The next run retries it."
    )
    expect(rows("Not stored")).toEqual(files(1))
    expect(actions().map(words)).toEqual(["Run now Archive run"])
  })

  test("folds a long list, whole once opened, and keeps it open across a reload", async () => {
    await show(
      [archiveRun({ notStored: files(7) })],
      [
        archiveRun({ notStored: files(7) }, true),
        parseRun({ outcome: "failed" }),
      ]
    )
    expect(words(item())).toContain(
      "7 reports could not be stored. The next run retries them."
    )
    expect(rows("Not stored")).toEqual(files(5))
    await press(button("Show all 7"))
    await press(button("Reload"))
    expect(items()).toHaveLength(2)
    expect(rows("Not stored")).toEqual(files(7))
  })

  test("of a failed run says its error, or that it recorded none", async () => {
    await show(
      [archiveRun({ outcome: "failed", error: "KSEI answered 405" })],
      [archiveRun({ outcome: "failed" })]
    )
    expect(title()).toBe("The archive run failed")
    expect(meta()).toBe(
      "Archive run, Dec 01, 10:00 WIB. The next run will try again."
    )
    expect(words(item())).toContain("KSEI answered 405")
    await press(button("Reload"))
    expect(words(item())).toContain("No error was recorded.")
  })
})

describe("a Deep backfill's item", () => {
  test("lists each failed probe and offers Deep backfill, which asks first", async () => {
    await show([
      deepBackfill({
        probeFailures: [
          { kind: "securities-statistics", year: 2020, message: "429" },
          { kind: "securities-holdings", year: 2021, message: "timed out" },
        ],
      }),
    ])
    expect(title()).toBe("The Deep backfill was partial")
    expect(meta()).toBe("Deep backfill, Dec 01, 10:00 WIB.")
    expect(words(item())).toContain(
      "2 probes failed. Their months weren't looked for; the next Deep backfill probes them again."
    )
    expect(rows("Probes failed")).toEqual([
      "Securities statistics 2020: 429",
      "Securities holdings 2021: timed out",
    ])
    expect(actions().map(words)).toEqual(["Deep backfill"])
    await press(actions()[0])
    expect(started).toEqual([])
    const confirm = document.querySelector('[role="dialog"]')
    expect(words(confirm)).toContain("Start a deep backfill?")
    await press(
      [...(confirm?.querySelectorAll("button") ?? [])].find(
        (each) => each.textContent === "Deep backfill"
      )
    )
    await vi.waitFor(() => expect(words(item())).toContain("Started deep-1."))
  })

  test("doesn't say the next archive run takes what only a Deep backfill looks for", async () => {
    await show(
      [deepBackfill({}, { notStored: files(1) })],
      [archiveRun({ trigger: "deep", outcome: "failed", error: "No listing" })]
    )
    expect(words(item())).toContain(
      "1 report could not be stored. The next archive run retries what KSEI lists; a Deep backfill looks for the rest again."
    )
    await press(button("Reload"))
    expect(title()).toBe("The Deep backfill failed")
    expect(words(item())).not.toContain("The next run will try again")
    expect(actions().map(words)).toEqual(["Deep backfill"])
  })
})

describe("the parse run's item", () => {
  test("lists each month it couldn't parse and why", async () => {
    await show([
      parseRun({
        parseFailures: [
          { date: "2026-10-30", message: "No sheet" },
          { date: "2026-11-30", message: "Row 214 doesn't add up" },
        ],
      }),
    ])
    expect(title()).toBe("The parse run was partial")
    expect(meta()).toBe("Parse run, Dec 01, 11:00 WIB.")
    expect(words(item())).toContain(
      "2 months could not be parsed. They keep any earlier parsed holdings. A report the parser rejected waits for Parse now, or for a new version of it or of the parser; the next run retries the rest."
    )
    expect(rows("Parse failures")).toEqual([
      "2026-10-30: No sheet",
      "2026-11-30: Row 214 doesn't add up",
    ])
  })

  test("of a failed run says its error, and keeps its parse failures", async () => {
    await show([
      parseRun({
        outcome: "failed",
        error: "ArchiveDb is down",
        parseFailures: [{ date: "2026-11-30", message: "No sheet" }],
      }),
    ])
    expect(title()).toBe("The parse run failed")
    expect(words(item())).toContain("ArchiveDb is down")
    expect(rows("Parse failures")).toEqual(["2026-11-30: No sheet"])
  })
})

describe("a missed run's item", () => {
  const missed = (job: "archive" | "parse"): KseiAttention => {
    const hour = job === "archive" ? "03" : "04"
    return {
      _tag: "MissedRun",
      job,
      at: `2026-12-02T${hour}:00:00.000Z`,
      next: `2026-12-03T${hour}:00:00.000Z`,
    }
  }

  test("says when each job's run was due, with its action", async () => {
    await show([missed("archive"), missed("parse")])
    expect([0, 1].map(title)).toEqual([
      "The scheduled archive run didn't start",
      "The scheduled parse run didn't start",
    ])
    expect([0, 1].map(meta)).toEqual([
      "Due Dec 02, 10:00 WIB, and none since. The next is due Dec 03, 10:00 WIB.",
      "Due Dec 02, 11:00 WIB, and none since. The next is due Dec 03, 11:00 WIB.",
    ])
    expect([0, 1].map((i) => actions(i).map(words))).toEqual([
      ["Run now Archive run"],
      ["Parse now Parse run"],
    ])
    for (const i of [0, 1])
      expect(actions(i)[0]?.className).toContain("border-strong")
    await press(actions(0)[0])
    await press(actions(1)[0])
    await vi.waitFor(() => expect(started).toEqual(["admin", "parse"]))
  })

  test("says what started once its item is gone, and not before", async () => {
    await show([missed("archive"), missed("parse")], [missed("parse")])
    const status = () => container.querySelector('section + [role="status"]')
    const region = status()
    expect(words(region)).toBe("")
    await press(actions(0)[0])
    await vi.waitFor(() => expect(words(item(0))).toContain("Started admin-1."))
    expect(words(region)).toBe("")
    await press(button("Reload"))
    expect(items()).toHaveLength(1)
    // The same element, or a screen reader says nothing.
    expect(status()).toBe(region)
    expect(words(region)).toBe("Archive run: started admin-1.")
  })

  test("says no more that a run started once it ends, as the day log says", async () => {
    const archive = (
      outcome: KseiLoggedRun["outcome"],
      id = "parse-1"
    ): KseiLoggedRun => ({
      ...ARCHIVE_RUN,
      kind: "archive",
      id: RunId.make(id),
      outcome,
      md5MismatchCount: 0,
      listingFailureCount: 0,
      notStoredCount: 0,
      probeFailureCount: null,
    })
    const parse = (
      outcome: KseiLoggedRun["outcome"],
      id = "parse-1"
    ): KseiLoggedRun => ({
      ...PARSE_RUN,
      kind: "parse-securities-holdings",
      id: RunId.make(id),
      outcome,
      parseFailureCount: 0,
    })
    for (const [logged, says] of [
      // The other job's run can have its id, and another run of its job end.
      [
        [
          parse("running"),
          archive("complete"),
          parse("complete", "cron-2026-12-01"),
        ],
        "Parse run: started parse-1.",
      ],
      [[parse("complete")], ""],
      [[parse("failed")], ""],
    ] as const) {
      await show([missed("parse")], [], logged)
      await press(actions(0)[0])
      await vi.waitFor(() => expect(words(item(0))).toContain("Started"))
      await press(button("Reload"))
      await press(button("Reload"))
      expect(words(container.querySelector('p[role="status"]'))).toBe(says)
      await act(async () => root.unmount())
      root = createRoot(container)
    }
  })
})

describe("the empty months' item", () => {
  test("names each empty month and offers Deep backfill", async () => {
    await show([{ _tag: "EmptyMonths", months: ["2021-12", "2022-06"] }])
    expect(title()).toBe("Securities holdings: 2 empty months")
    expect(meta()).toBe(
      "Each report the archive holds of them has no equity in it, as KSEI's file of a holiday can. A Deep backfill looks for their reports on earlier days."
    )
    expect(rows("Empty months")).toEqual(["December 2021", "June 2022"])
    expect(actions().map(words)).toEqual(["Deep backfill"])
  })
})

describe("the late reports' item", () => {
  test("lists a kind's months with their deadlines, and offers no action", async () => {
    await show([
      {
        _tag: "LateReports",
        kind: "securities-statistics",
        months: [
          { month: "2026-12", deadline: "2027-01-07T03:00:00.000Z" },
          { month: "2026-11", deadline: "2026-12-07T03:00:00.000Z" },
        ],
      },
      {
        _tag: "LateReports",
        kind: "securities-holdings",
        months: [{ month: "2026-12", deadline: "2027-01-07T03:00:00.000Z" }],
      },
    ])
    expect([0, 1].map(title)).toEqual([
      "Securities statistics: 2 late reports",
      "Securities holdings: 1 late report",
    ])
    expect([0, 1].map(meta)).toEqual([
      "The archive doesn't hold them. KSEI may not have published them.",
      "The archive doesn't hold it. KSEI may not have published it.",
    ])
    expect(rows("Late reports")).toEqual([
      "December 2026: due Jan 07, 2027, 10:00 WIB",
      "November 2026: due Dec 07, 2026, 10:00 WIB",
    ])
    expect(actions()).toEqual([])
    expect(actions(1)).toEqual([])
  })

  test("folds a whole range of late months", async () => {
    await show([
      {
        _tag: "LateReports",
        kind: "securities-holdings",
        months: Array.from({ length: 12 }, (_, i) => ({
          month: `2025-${String(12 - i).padStart(2, "0")}`,
          deadline: "2026-01-07T03:00:00.000Z",
        })),
      },
    ])
    expect(rows("Late reports")).toHaveLength(5)
    await press(button("Show all 12"))
    expect(rows("Late reports")).toHaveLength(12)
  })
})

test("each action is its job's, outlined, and disabled while a rerun is in progress", async () => {
  await show(
    [archiveRun({}), parseRun({})],
    [deepBackfill({}, {}, true), parseRun({}, true)]
  )
  expect([0, 1].map((i) => actions(i).map(words))).toEqual([
    ["Run now Archive run"],
    ["Parse now Parse run"],
  ])
  const disabled = () =>
    [0, 1].map((i) => actions(i)[0]?.getAttribute("aria-disabled") === "true")
  for (const i of [0, 1])
    expect(actions(i)[0]?.className).toContain("border-strong")
  expect(disabled()).toEqual([false, false])
  await press(actions(0)[0])
  await press(actions(1)[0])
  await vi.waitFor(() => expect(started).toEqual(["admin", "parse"]))
  await press(button("Reload"))
  expect(disabled()).toEqual([true, true])
  expect(
    items().map((each) => words(each)?.includes("A run is in progress"))
  ).toEqual([true, true])
})
