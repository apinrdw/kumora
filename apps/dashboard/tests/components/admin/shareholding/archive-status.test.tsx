import { describe, expect, test } from "vitest"

import { ArchiveStatusLine } from "@/components/admin/shareholding/archive-status"
import type { ArchiveStatus } from "@/server/shareholding/archive-status"

import { renderAt } from "../../../support/render-at.tsx"

const line = async (status: Partial<ArchiveStatus>) => {
  const html = await renderAt("/", () => (
    <ArchiveStatusLine
      status={{
        state: "current",
        attention: [],
        waiting: { inProgress: [], toParse: [] },
        ...status,
      }}
    />
  ))
  return {
    html,
    text: html
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      // renderAt's empty outlet.
      .replace(/Not Found\s*$/, "")
      .trim(),
  }
}

const waits = (waiting: Partial<ArchiveStatus["waiting"]>) =>
  line({
    state: "waiting",
    waiting: { inProgress: [], toParse: [], ...waiting },
  })

const ATTENTION: ArchiveStatus["attention"][number] = {
  _tag: "Sectors",
  run: { _tag: "Failed", message: "IDX answered 503" },
  ranAt: "2026-11-17T15:00:00.000Z",
}

test("Current says every held report is parsed", async () => {
  expect((await line({})).text).toBe(
    "Current Every held report is parsed, and no run needs attention."
  )
})

describe("Waiting", () => {
  test("says which run is in progress", async () => {
    expect((await waits({ inProgress: ["archive"] })).text).toBe(
      "Waiting An archive run is in progress."
    )
    expect((await waits({ inProgress: ["archive", "above-1"] })).text).toBe(
      "Waiting An archive run and a parse run of Holders above 1% are in progress."
    )
  })

  test("says Parse now takes the dates to parse, of no schedule", async () => {
    expect(
      (await waits({ toParse: [{ kind: "above-5", dates: 1 }] })).text
    ).toBe(
      "Waiting 1 day of Holders above 5% is stale or not parsed yet. Parse now takes it."
    )
    const { text } = await waits({
      toParse: [
        { kind: "above-5", dates: 2 },
        { kind: "above-1", dates: 1 },
      ],
    })
    expect(text).toBe(
      "Waiting 2 days of Holders above 5% and 1 month of Holders above 1% are stale or not parsed yet. Parse now takes them."
    )
  })

  test("says the run in progress takes its kind's dates", async () => {
    expect(
      (
        await waits({
          inProgress: ["above-5"],
          toParse: [
            { kind: "above-5", dates: 2 },
            { kind: "above-1", dates: 1 },
          ],
        })
      ).text
    ).toBe(
      "Waiting A parse run of Holders above 5% is in progress. The parse run in progress will take 2 days of Holders above 5%. 1 month of Holders above 1% is stale or not parsed yet. Parse now takes it."
    )
  })
})

test("Needs attention counts its items, then what waits", async () => {
  expect(
    (await line({ state: "needs-attention", attention: [ATTENTION] })).text
  ).toBe("Needs attention 1 thing to look at.")
  expect(
    (
      await line({
        state: "needs-attention",
        attention: [ATTENTION, ATTENTION],
        waiting: { inProgress: ["archive"], toParse: [] },
      })
    ).text
  ).toBe("Needs attention 2 things to look at. An archive run is in progress.")
})

describe("Nothing archived", () => {
  test("offers Run now as a primary button", async () => {
    const { html, text } = await line({ state: "nothing-archived" })
    expect(text).toBe(
      "Nothing archived Run now stores the reports IDX lists. Run now Archive run"
    )
    expect(html).toContain("hover:bg-accent-hover")
    expect((await line({})).html).not.toContain("<button")
  })

  test("says its first run is in progress, or what failed", async () => {
    const { html, text } = await line({
      state: "nothing-archived",
      waiting: { inProgress: ["archive"], toParse: [] },
    })
    expect(text).toContain("Nothing archived An archive run is in progress.")
    expect(html).toContain('title="A run is in progress"')
    expect(
      (await line({ state: "nothing-archived", attention: [ATTENTION] })).text
    ).toContain("1 thing to look at. Run now stores the reports IDX lists.")
  })
})
