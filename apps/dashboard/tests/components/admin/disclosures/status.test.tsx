// @vitest-environment happy-dom
import { WibDate } from "@workspace/relay"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { describe, expect, onTestFinished, test, vi } from "vitest"

import { DisclosureStatusLine } from "@/components/admin/disclosures/status"
import type {
  DisclosureAttention,
  DisclosureStatus,
} from "@/server/disclosures/disclosure-status"
import { DisclosureKey } from "@/server/disclosures/key"

import { mountAt, renderAt } from "../../../support/render-at.tsx"

// The server functions, which a browser calls over HTTP.
vi.mock("@/server/admin/disclosures.functions", () => ({
  runDisclosuresNowFn: () => Promise.resolve({ id: "admin-1" }),
}))

vi.mock("@/server/admin/register-reports.functions", () => ({
  parseRegisterReportsNowFn: () => Promise.resolve({ id: "admin-2" }),
}))

vi.mock("@/server/admin/ownership-changes.functions", () => ({
  parseOwnershipChangesNowFn: () => Promise.resolve({ id: "admin-3" }),
}))

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const NOW = "2026-12-01T09:31:00.000Z"

const CURRENT: DisclosureStatus = {
  state: "current",
  attention: [],
  newlyUnavailable: 0,
  waiting: { attachments: 0, backfillLeft: 0, olderRules: 0, failed: false },
  runs: {
    running: null,
    last: {
      startedAt: "2026-12-01T09:15:00.000Z",
      finishedAt: "2026-12-01T09:15:40.000Z",
      outcome: "complete",
      budgetSpent: false,
    },
  },
  schedule: { nextRun: "2026-12-01T09:45:00.000Z" },
}

const UNREAD: DisclosureAttention = {
  _tag: "Unread",
  since: "2026-12-01T07:49:00.000Z",
  failed: 6,
  error: "IDX answered 503",
}
const STUCK: DisclosureAttention = {
  _tag: "StuckDay",
  day: WibDate.make("2026-11-28"),
  attachments: {
    total: 2,
    downloads: 2,
    since: "2026-11-29T03:15:00.000Z",
    unavailableFrom: "2026-12-06T03:15:00.000Z",
  },
  unlisted: null,
  paths: [],
}
const UNLISTED: DisclosureAttention = {
  _tag: "StuckDay",
  day: WibDate.make("2024-02-29"),
  attachments: null,
  unlisted: {
    since: "2026-11-29T03:15:00.000Z",
    days: 2,
    last: "2026-12-01T09:15:00.000Z",
    message: "IDX answered 500",
  },
  paths: [],
}
const UNAVAILABLE: DisclosureAttention = {
  _tag: "Unavailable",
  attachment: {
    disclosure: DisclosureKey.make("20261102090000-B/2"),
    path: "/StaticData/d.pdf",
    day: WibDate.make("2026-11-02"),
    firstFailedAt: "2026-11-22T03:00:00.000Z",
    unavailableAt: "2026-11-29T03:00:00.000Z",
    lastError: "IDX answered 503",
    lastStatus: 503,
  },
}
const SKIPPED: DisclosureAttention = {
  _tag: "SkippedEntries",
  startedAt: "2026-12-01T09:15:00.000Z",
  total: 1,
  skipped: ["IDX listed an entry"],
}
const FAILED: DisclosureAttention = {
  _tag: "RunFailed",
  startedAt: "2026-12-01T09:15:00.000Z",
  error: "IDX answered 503",
}

const render = async (status: Partial<DisclosureStatus> = {}) => {
  const shown = await renderAt("/", () => (
    <DisclosureStatusLine status={{ ...CURRENT, ...status }} now={NOW} />
  ))
  const doc = new DOMParser().parseFromString(shown, "text/html")
  return {
    text: shown.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "),
    sentence: doc.querySelectorAll("p")[1]?.textContent,
    button: doc.querySelector("button")!,
  }
}

const PRIMARY = "bg-primary"

describe("the Disclosure status", () => {
  test("says why the archive is current, and names the last and the next run", async () => {
    const { text, sentence } = await render()
    expect(text).toMatch(/^ ?Current/)
    expect(sentence).toBe(
      "Nothing waits in the last 7 days, and every older day is complete back to 3 July 2023."
    )
    expect(text).toContain("Last run Dec 01, 16:15 WIB Complete")
    expect(text).toContain("Next run Dec 01, 16:45 WIB")
  })

  test.each<[string, DisclosureStatus["waiting"], string]>([
    [
      "attachments and the backfill",
      { attachments: 12, backfillLeft: 900, olderRules: 0, failed: false },
      "12 attachments wait in the last 7 days and the backfill has 900 days left.",
    ],
    [
      "one day of the backfill",
      { attachments: 0, backfillLeft: 1, olderRules: 0, failed: false },
      "Nothing waits in the last 7 days and the backfill has 1 day left.",
    ],
    [
      "a failure younger than its limit",
      { attachments: 1, backfillLeft: 0, olderRules: 0, failed: true },
      "1 attachment waits in the last 7 days and the last run failed.",
    ],
    [
      "disclosures on older category rules",
      { attachments: 0, backfillLeft: 0, olderRules: 3000, failed: false },
      "Nothing waits in the last 7 days and 3,000 disclosures are to be categorized again.",
    ],
    [
      "one disclosure on older category rules",
      { attachments: 0, backfillLeft: 0, olderRules: 1, failed: false },
      "Nothing waits in the last 7 days and 1 disclosure is to be categorized again.",
    ],
  ])("says what it waits for: %s", async (_, waiting, expected) => {
    const { text, sentence } = await render({ state: "waiting", waiting })
    expect(text).toMatch(/^ ?Waiting/)
    expect(sentence).toBe(expected)
  })

  test.each<[ReadonlyArray<DisclosureAttention>, string]>([
    [[UNREAD], "No run has read IDX's lists since Dec 01, 14:49 WIB."],
    [
      [{ ...UNREAD, since: null }],
      "No run has read IDX's lists in the last 7 days.",
    ],
    [[FAILED], "The last run failed."],
    [
      [UNREAD, STUCK, UNLISTED, UNAVAILABLE, SKIPPED],
      "No run has read IDX's lists since Dec 01, 14:49 WIB, 2 attachments are stuck, 1 older day can't be listed, 1 attachment became unavailable, and the last run skipped 1 listing entry.",
    ],
  ])("says what needs attention", async (attention, expected) => {
    const { text, sentence } = await render({
      state: "needs-attention",
      attention,
      newlyUnavailable: attention.filter((each) => each === UNAVAILABLE).length,
    })
    expect(text).toMatch(/^ ?Needs attention/)
    expect(sentence).toBe(expected)
  })

  test("counts every newly unavailable attachment, past those listed", async () => {
    const { sentence } = await render({
      state: "needs-attention",
      attention: [UNAVAILABLE],
      newlyUnavailable: 150,
    })
    expect(sentence).toBe("150 attachments became unavailable.")
  })

  test("says a stage runs no schedule, and names no next run", async () => {
    const { text, sentence } = await render({ schedule: null })
    expect(sentence).toMatch(/2023\. This stage runs no schedule\.$/)
    expect(text).not.toContain("Next run")
  })

  test("an empty archive has the one primary Run now", async () => {
    const { text, sentence, button } = await render({
      state: "nothing-archived",
      runs: { running: null, last: null },
      schedule: null,
    })
    expect(text).toMatch(/^ ?Nothing archived/)
    expect(sentence).toBe(
      "The first run stores the last 7 days, then works back to 3 July 2023. This stage runs no schedule."
    )
    expect(text).toContain("No run yet")
    expect(button.className).toContain(PRIMARY)
  })

  test("otherwise Run now is outlined, and quiet while an item repeats it", async () => {
    const outlined = (await render()).button.className
    expect(outlined).not.toContain(PRIMARY)
    for (const attention of [[SKIPPED], [UNAVAILABLE]])
      expect(
        (await render({ state: "needs-attention", attention })).button.className
      ).toBe(outlined)
    for (const attention of [[UNREAD], [FAILED], [STUCK], [UNLISTED]]) {
      const quiet = (await render({ state: "needs-attention", attention }))
        .button.className
      expect(quiet).not.toBe(outlined)
      expect(quiet).toContain("bg-transparent")
    }
  })

  test("a run in progress shows beside the last finished one", async () => {
    const { text } = await render({
      runs: { ...CURRENT.runs, running: "2026-12-01T09:30:20.000Z" },
    })
    expect(text).toMatch(/^ ?Current/)
    expect(text).toContain("A run is in progress")
    expect(text).toContain("Run in progress for 40 s")
    expect(text).toContain("Last run Dec 01, 16:15 WIB Complete")
  })

  test("a partial run that only spent its budget reads neutral", async () => {
    const last = { ...CURRENT.runs.last!, outcome: "partial" as const }
    const spent = await renderAt("/", () => (
      <DisclosureStatusLine
        status={{
          ...CURRENT,
          runs: { running: null, last: { ...last, budgetSpent: true } },
        }}
        now={NOW}
      />
    ))
    expect(spent).toContain("Partial, budget spent")
    expect(spent).not.toContain("text-warning")
    const partial = await renderAt("/", () => (
      <DisclosureStatusLine
        status={{ ...CURRENT, runs: { running: null, last } }}
        now={NOW}
      />
    ))
    expect(partial).toContain("text-warning")
  })
})

test("Run now can hold the focus while a run is in progress", async () => {
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  onTestFinished(async () => {
    await act(async () => root.unmount())
    container.remove()
  })
  await mountAt(root, "/", () => (
    <DisclosureStatusLine
      status={{ ...CURRENT, runs: { ...CURRENT.runs, running: NOW } }}
      now={NOW}
    />
  ))
  const button = container.querySelector("button")
  expect(button?.getAttribute("aria-disabled")).toBe("true")
  expect(button?.disabled).toBe(false)
})
