import { describe, expect, test } from "vitest"

import { ArchiveStatusLine } from "@/components/admin/shareholding/archive-status"
import type { ArchiveStatus } from "@/server/shareholding/archive-status"

import { renderAt } from "../../../support/render-at.tsx"

// 21:00 WIB.
const SCHEDULE = { nextParseRun: "2026-11-14T14:00:00.000Z" }

const line = async (status: Partial<ArchiveStatus>) => {
  const html = await renderAt("/", () => (
    <ArchiveStatusLine
      status={{
        state: "current",
        attention: [],
        waiting: { inProgress: [], toParse: [] },
        schedule: SCHEDULE,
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

const waits = (
  waiting: Partial<ArchiveStatus["waiting"]>,
  schedule: ArchiveStatus["schedule"] = SCHEDULE
) =>
  line({
    state: "waiting",
    schedule,
    waiting: { inProgress: [], toParse: [], ...waiting },
  })

const ATTENTION: ArchiveStatus["attention"][number] = {
  _tag: "Sectors",
  run: { _tag: "Failed", message: "IDX answered 503" },
  ranAt: "2026-11-17T15:00:00.000Z",
}

test("Current says every held report is parsed", async () => {
  expect((await line({})).text).toBe(
    "Current Every held report of the four kinds is parsed, and no run needs attention."
  )
})

describe("Waiting", () => {
  test("says which run is in progress", async () => {
    expect((await waits({ inProgress: ["archive"] })).text).toBe(
      "Waiting An archive run is in progress."
    )
    expect((await waits({ inProgress: ["profile-snapshot"] })).text).toBe(
      "Waiting A profile snapshot run is in progress."
    )
    expect((await waits({ inProgress: ["archive", "above-1"] })).text).toBe(
      "Waiting An archive run and a parse run of Holders above 1% are in progress."
    )
  })

  const ONE: ArchiveStatus["waiting"]["toParse"] = [
    { kind: "above-5", dates: 1 },
  ]
  const THREE: ArchiveStatus["waiting"]["toParse"] = [
    { kind: "above-5", dates: 2 },
    { kind: "above-1", dates: 1 },
  ]

  test("names the next scheduled run that takes the dates to parse", async () => {
    expect((await waits({ toParse: ONE })).text).toBe(
      "Waiting 1 day of Holders above 5% is stale or not parsed yet. The scheduled parse run at Nov 14, 21:00 WIB takes it."
    )
    expect((await waits({ toParse: THREE })).text).toBe(
      "Waiting 2 days of Holders above 5% and 1 month of Holders above 1% are stale or not parsed yet. The scheduled parse runs at Nov 14, 21:00 WIB take them."
    )
  })

  test("says Parse now takes them where no schedule runs", async () => {
    expect((await waits({ toParse: ONE }, null)).text).toBe(
      "Waiting 1 day of Holders above 5% is stale or not parsed yet. Parse now takes it. This stage runs no schedule."
    )
    expect((await waits({ toParse: THREE }, null)).text).toBe(
      "Waiting 2 days of Holders above 5% and 1 month of Holders above 1% are stale or not parsed yet. Parse now takes them. This stage runs no schedule."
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
      "Waiting A parse run of Holders above 5% is in progress. The parse run in progress will take 2 days of Holders above 5%. 1 month of Holders above 1% is stale or not parsed yet. The scheduled parse run at Nov 14, 21:00 WIB takes it."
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

test("every status says when its stage runs no schedule", async () => {
  expect((await line({ schedule: null })).text).toBe(
    "Current Every held report of the four kinds is parsed, and no run needs attention. This stage runs no schedule."
  )
  expect(
    (await line({ state: "nothing-archived", schedule: null })).text
  ).toContain(
    "Run now stores the reports IDX lists. This stage runs no schedule."
  )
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
