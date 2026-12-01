import { describe, expect, test, vi } from "vitest"

import { KseiStatusLine } from "@/components/admin/ksei/archive-status"
import { KseiJobs } from "@/components/admin/ksei/jobs"
import { RunId } from "@/server/archive/run"
import type { RunView } from "@/server/archive/run-view"
import type { ParseRunResult } from "@/server/holdings/parse-run-result"
import type { KseiArchiveStatus } from "@/server/ksei/archive-status"
import type { KseiRunResult } from "@/server/ksei/run-result"

import { renderAt } from "../../../support/render-at.tsx"

vi.mock("@/server/admin/ksei.functions", () => ({
  deepBackfillKseiFn: vi.fn<() => void>(),
  parseKseiNowFn: vi.fn<() => void>(),
  runKseiNowFn: vi.fn<() => void>(),
}))

const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    // renderAt's empty outlet.
    .replace(/Not Found\s*$/, "")
    .trim()

const line = async (status: Partial<KseiArchiveStatus>) => {
  const html = await renderAt("/", () => (
    <KseiStatusLine
      status={{
        state: "current",
        attention: [],
        waiting: { inProgress: [], toParse: [] },
        newest: "2026-11",
        due: { month: "2026-12", deadline: "2027-01-07T03:00:00.000Z" },
        schedule: { nextParseRun: "2026-12-02T04:00:00.000Z" },
        ...status,
      }}
    />
  ))
  return { html, text: textOf(html) }
}

const waits = async (
  waiting: Partial<KseiArchiveStatus["waiting"]>,
  status: Partial<KseiArchiveStatus> = {}
) =>
  (
    await line({
      state: "waiting",
      waiting: { inProgress: [], toParse: [], ...waiting },
      ...status,
    })
  ).text

const ARCHIVE_RUN: KseiRunResult = {
  id: RunId.make("cron-2026-12-01"),
  trigger: "cron",
  startedAt: "2026-12-01T03:00:00.000Z",
  finishedAt: "2026-12-01T03:01:12.000Z",
  outcome: "complete",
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

const ATTENTION: KseiArchiveStatus["attention"][number] = {
  _tag: "ArchiveRun",
  run: { ...ARCHIVE_RUN, outcome: "failed" },
  rerunning: false,
}

describe("Current", () => {
  test("names the newest month held and parsed and the next deadline", async () => {
    const { text, html } = await line({})
    expect(text).toBe(
      "Current November 2026 is held and parsed. December 2026's reports are due by Jan 07, 2027, 10:00 WIB."
    )
    expect(html).not.toContain("<button")
  })

  test("says no deadline that has passed", async () => {
    expect((await line({ due: null })).text).toBe(
      "Current November 2026 is held and parsed."
    )
  })

  test("says no month has both its reports", async () => {
    expect((await line({ newest: null, due: null })).text).toBe(
      "Current No run needs attention. No month has both its reports yet."
    )
  })
})

describe("Waiting", () => {
  test("says which runs are in progress", async () => {
    expect(await waits({ inProgress: ["archive-run"] })).toBe(
      "Waiting An archive run is in progress."
    )
    expect(await waits({ inProgress: ["deep-backfill", "parse-run"] })).toBe(
      "Waiting A Deep backfill and a parse run are in progress."
    )
  })

  test("names the month to parse, or counts them, and the scheduled run that takes them", async () => {
    expect(await waits({ toParse: ["2026-11"] })).toBe(
      "Waiting November 2026's holdings are stale or not parsed yet. The scheduled parse run at Dec 02, 11:00 WIB takes them."
    )
    expect(await waits({ toParse: ["2026-10", "2026-11"] })).toBe(
      "Waiting 2 months of Securities holdings are stale or not parsed yet. The scheduled parse run at Dec 02, 11:00 WIB takes them."
    )
    expect(
      await waits({ inProgress: ["parse-run"], toParse: ["2026-11"] })
    ).toBe(
      "Waiting A parse run is in progress. November 2026's holdings are stale or not parsed yet. The parse run in progress takes them."
    )
  })
})

describe("a stage that runs no schedule", () => {
  test("says so, and that Parse now takes what waits", async () => {
    expect(await waits({ toParse: ["2026-11"] }, { schedule: null })).toBe(
      "Waiting November 2026's holdings are stale or not parsed yet. Parse now takes them. This stage runs no schedule."
    )
    expect((await line({ schedule: null })).text).toContain(
      "This stage runs no schedule."
    )
    expect(
      (await line({ state: "nothing-archived", schedule: null })).text
    ).toBe(
      "Nothing archived Run now stores the reports KSEI lists. This stage runs no schedule. Run now Archive run"
    )
  })
})

test("Needs attention counts its items, then what waits", async () => {
  expect(
    (
      await line({
        state: "needs-attention",
        attention: [ATTENTION],
        waiting: { inProgress: ["archive-run"], toParse: ["2026-11"] },
      })
    ).text
  ).toBe(
    "Needs attention 1 thing to look at. An archive run is in progress. November 2026's holdings are stale or not parsed yet. The scheduled parse run at Dec 02, 11:00 WIB takes them."
  )
})

describe("Nothing archived", () => {
  test("offers Run now as a primary button", async () => {
    const { html, text } = await line({ state: "nothing-archived" })
    expect(text).toBe(
      "Nothing archived Run now stores the reports KSEI lists. Run now Archive run"
    )
    expect(html).toContain("hover:bg-accent-hover")
  })

  test("says its first run is in progress, or what failed", async () => {
    for (const run of ["archive-run", "deep-backfill"] as const) {
      const { html } = await line({
        state: "nothing-archived",
        waiting: { inProgress: [run], toParse: [] },
      })
      expect(html).toContain('title="A run is in progress"')
    }
    expect(
      (await line({ state: "nothing-archived", attention: [ATTENTION] })).text
    ).toContain("1 thing to look at. Run now stores the reports KSEI lists.")
  })
})

describe("the jobs", () => {
  const view = <Run,>(result: Run, inProgress = false): RunView<never> =>
    ({ result, inProgress, workflowStatus: null }) as RunView<never>

  const jobs = async (
    lastRun: RunView<KseiRunResult> | undefined,
    lastParseRun: RunView<ParseRunResult> | undefined
  ) => {
    const html = await renderAt("/", () => (
      <KseiJobs
        lastRun={lastRun}
        lastParseRun={lastParseRun}
        now="2026-12-01T03:02:00.000Z"
      />
    ))
    return { html, text: textOf(html) }
  }

  test("show each last run, with quiet actions", async () => {
    const { html, text } = await jobs(view(ARCHIVE_RUN), view(PARSE_RUN))
    expect(text).toBe(
      "Jobs Archive run Complete Dec 01, 10:00 WIB 72 checked Run now Archive run Parse run Partial Dec 01, 11:00 WIB Parse now Parse run"
    )
    expect(html).not.toContain("hover:bg-accent-hover")
    expect(html).not.toContain("border-strong")
  })

  test("name a Deep backfill, and hold both its counts and its action while it runs", async () => {
    const { html, text } = await jobs(
      view(
        {
          ...ARCHIVE_RUN,
          trigger: "deep",
          finishedAt: null,
          outcome: "running",
          reportsChecked: 0,
        },
        true
      ),
      undefined
    )
    expect(text).toContain(
      "Archive run Running Dec 01, 10:00 WIB Running for 2 min 0 s Deep backfill Run now Archive run A run is in progress Parse run Never"
    )
    expect(text).not.toContain("checked")
    expect(html).toContain('title="A run is in progress"')
  })
})
