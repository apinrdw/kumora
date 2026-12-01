import { describe, expect, test } from "vitest"

import { ProfileSnapshotCard } from "@/components/admin/shareholding/profile-snapshot-card"
import { RunId } from "@/server/archive/run"
import type { ProfileSnapshotResult } from "@/server/profile-snapshots/run-result"
import { MAX_PROFILES } from "@/server/sectors/sync"
import { StockCode } from "@workspace/relay"

import { renderAt } from "../../../support/render-at.tsx"

const COMPLETE: ProfileSnapshotResult = {
  id: RunId.make("cron-2026-12-04"),
  trigger: "cron",
  startedAt: "2026-12-04T18:05:00.000Z",
  finishedAt: "2026-12-04T18:22:30.000Z",
  outcome: "complete",
  companies: 950,
  changed: 12,
  unchanged: 938,
  failures: [],
  kept: [],
  error: null,
}

const code = (text: string) => StockCode.make(text)

const text = (html: string) =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")

const render = (
  result: ProfileSnapshotResult | undefined,
  inProgress = false
) =>
  renderAt("/", () => (
    <ProfileSnapshotCard
      lastRun={
        result === undefined
          ? undefined
          : { result, inProgress, workflowStatus: null }
      }
      nextRun="2026-12-11T18:05:00.000Z"
      now="2026-12-05T02:00:00.000Z"
    />
  ))

const card = async (...args: Parameters<typeof render>) =>
  text(await render(...args))

describe("the profile snapshot card", () => {
  test("says no run has happened yet, and when the next starts", async () => {
    const html = await card(undefined)
    expect(html).toContain("No profile snapshot run has happened yet.")
    expect(html).toContain(
      "Production runs every Saturday at 01:05 WIB. Next: Dec 12, 01:05 WIB."
    )
    expect(html).toContain("Run now")
  })

  test("shows a complete run's outcome and counts, with no notes", async () => {
    const html = await card(COMPLETE)
    expect(html).toContain("Complete")
    expect(html).toContain("took 17 min 30 s")
    expect(html).toContain("Companies read 950")
    expect(html).toContain("Changed 12")
    expect(html).toContain("Unchanged 938")
    expect(html).toContain("Failed 0")
    expect(html).not.toContain("could not be read")
    expect(html).not.toContain("came back empty")
  })

  test("lists each failure's reason with its companies, and each kept list", async () => {
    const html = await card({
      ...COMPLETE,
      outcome: "partial",
      unchanged: 935,
      failures: [
        { code: code("AADI"), message: "IDX answered 500" },
        { code: code("BBCA"), message: "IDX couldn't be reached" },
        { code: code("BYAN"), message: "IDX answered 500" },
      ],
      kept: [
        { code: code("EMAS"), lists: ["directors", "subsidiaries"] },
        { code: code("TLKM"), lists: ["directors"] },
      ],
    })
    expect(html).toContain("Partial")
    expect(html).toContain("Companies read 947")
    expect(html).toContain("Failed 3")
    expect(html).toContain(
      "3 companies could not be read. They keep their last copies; the next run reads them again."
    )
    expect(html).toContain("IDX answered 500: AADI, BYAN")
    expect(html).toContain("IDX couldn't be reached: BBCA")
    expect(html).toContain(
      "2 companies had a list come back empty. The last copy, which had rows, is kept."
    )
    expect(html).toContain("Directors: EMAS, TLKM")
    expect(html).toContain("Subsidiaries: EMAS")
  })

  test("says it in the singular for one", async () => {
    const html = await card({
      ...COMPLETE,
      outcome: "partial",
      failures: [{ code: code("AADI"), message: "IDX answered 500" }],
      kept: [{ code: code("EMAS"), lists: ["directors"] }],
    })
    expect(html).toContain(
      "1 company could not be read. It keeps its last copy; the next run reads it again."
    )
    expect(html).toContain("1 company had a list come back empty.")
  })

  test("shows why a failed run ended", async () => {
    const html = await card({
      ...COMPLETE,
      outcome: "failed",
      error: "Refused at AADI: IDX answered 403",
    })
    expect(html).toContain("Run failed: Refused at AADI: IDX answered 403")
  })

  test("starts no run while one is in progress", async () => {
    const running = {
      ...COMPLETE,
      finishedAt: null,
      outcome: "running",
    } as const
    const button = (html: string) => /<button[^>]*>/.exec(html)?.[0] ?? ""
    const html = await render(running, true)
    expect(text(html)).toContain("A run is in progress")
    expect(button(html)).toContain("A run is in progress")
    expect(button(await render(COMPLETE))).not.toContain("A run is in progress")
  })

  test("shows every company of the longest lists in few elements", async () => {
    const codes = Array.from({ length: MAX_PROFILES }, (_, i) =>
      code(
        [17576, 676, 26, 1]
          .map((place) =>
            String.fromCharCode(65 + (Math.floor(i / place) % 26))
          )
          .join("")
      )
    )
    const last = codes.at(-1) ?? ""
    const html = await render({
      ...COMPLETE,
      outcome: "partial",
      failures: codes.map((of) => ({ code: of, message: "IDX answered 500" })),
      kept: codes.map((of) => ({ code: of, lists: ["directors"] })),
    })
    expect(html.match(/<li/g)).toHaveLength(2)
    expect(text(html).split(last)).toHaveLength(3)
    expect(text(html)).toContain("and 4,950 more")
  })
})
