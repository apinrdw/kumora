// @vitest-environment happy-dom
import { WibDate } from "@workspace/relay"
import { loadServerFn } from "@workspace/server/loader"
import { Deferred, Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import {
  DisclosureAllDaysCard,
  type ReadDisclosureDay,
} from "@/components/admin/disclosures/all-days-card"
import { DisclosureBackfillCard } from "@/components/admin/disclosures/backfill-card"
import type {
  DisclosureCoverage,
  DisclosureCoverageState,
} from "@/server/disclosures/coverage"
import type { DisclosureDayDetail } from "@/server/disclosures/day-detail"
import { DisclosureKey } from "@/server/disclosures/key"

import {
  endedSession,
  sentTo,
  SIGN_IN,
} from "../../../support/ended-session.ts"
import { renderAt } from "../../../support/render-at.tsx"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

const day = (
  date: string,
  state: DisclosureCoverageState,
  waiting = 0,
  stuck = 0
) => ({
  date: WibDate.make(date),
  state,
  waiting,
  stuckAttachments: stuck,
})

const JULY: DisclosureCoverage = {
  earliestDay: WibDate.make("2023-07-03"),
  recentFrom: WibDate.make("2023-07-06"),
  recentWaiting: 0,
  complete: 1,
  recent: 0,
  incomplete: 1,
  stuck: 0,
  notListed: 1,
  backfillLeft: 2,
  months: [
    {
      month: "2023-07",
      days: [
        null,
        null,
        day("2023-07-03", "complete"),
        day("2023-07-04", "incomplete", 1),
        day("2023-07-05", "not-listed"),
      ],
    },
  ],
}

// December 2025, half done, and the first days of January 2026, all recent.
const TWO_YEARS: DisclosureCoverage = {
  earliestDay: WibDate.make("2025-12-01"),
  recentFrom: WibDate.make("2026-01-01"),
  recentWaiting: 0,
  complete: 2,
  recent: 1,
  incomplete: 1,
  stuck: 0,
  notListed: 2,
  backfillLeft: 2,
  months: [
    {
      month: "2025-12",
      days: [
        day("2025-12-01", "complete"),
        day("2025-12-02", "complete"),
        day("2025-12-03", "incomplete", 2),
        day("2025-12-04", "not-listed"),
      ],
    },
    {
      month: "2026-01",
      days: [day("2026-01-01", "recent", 3), day("2026-01-02", "not-listed")],
    },
  ],
}

const DETAIL: DisclosureDayDetail = {
  date: WibDate.make("2025-12-03"),
  state: "incomplete",
  disclosures: 120,
  stored: 240,
  waiting: 3,
  stuckAttachments: 0,
  unlisted: null,
  unavailable: 1,
  listedAt: "2025-12-03T20:00:00.000Z",
  completeAt: null,
  waitingAttachments: [
    {
      disclosure: DisclosureKey.make("20251203090000-A/1"),
      path: "/StaticData/a.pdf",
      firstFailedAt: "2025-12-04T03:00:00.000Z",
      lastError: "IDX answered 503",
      storageFirstFailedAt: null,
      storageError: null,
    },
    {
      disclosure: DisclosureKey.make("20251203090000-A/1"),
      path: "/StaticData/b.pdf",
      firstFailedAt: null,
      lastError: null,
      storageFirstFailedAt: null,
      storageError: null,
    },
  ],
  unavailableAttachments: [
    {
      disclosure: DisclosureKey.make("20251203090000-A/2"),
      path: "/StaticData/gone.pdf",
      unavailableAt: "2025-12-11T03:00:00.000Z",
      lastError: "IDX answered 404",
    },
  ],
}

const answer: ReadDisclosureDay = (date) => Effect.succeed({ ...DETAIL, date })

const cards = (coverage: DisclosureCoverage) => (
  <>
    <DisclosureBackfillCard coverage={coverage} />
    <DisclosureAllDaysCard
      coverage={coverage}
      readAt="2026-01-02T03:00:00.000Z"
      readDay={answer}
    />
  </>
)

const html = (coverage: DisclosureCoverage) =>
  renderAt("/", () => cards(coverage))

// What the coverage card said and did that its replacement keeps.
describe("the disclosure coverage", () => {
  test("says the earliest day it holds and how many days are in each state", async () => {
    expect(text(await html(JULY))).toMatch(
      /Holds disclosures from 2023-07-03 ?\. 1 day complete, 1 incomplete, 1 not yet listed\./
    )
  })

  test("counts the recent days apart from the incomplete", async () => {
    expect(text(await html(TWO_YEARS))).toContain(
      "2 days complete, 1 recent, 1 incomplete, 2 not yet listed."
    )
  })

  test("says when it holds no disclosure yet", async () => {
    expect(text(await html({ ...JULY, earliestDay: null }))).toContain(
      "The archive holds no disclosure yet."
    )
  })

  test("says which days a run takes up", async () => {
    expect(text(await html(JULY))).toContain(
      "Each run takes up the newest incomplete days before the last 7."
    )
  })

  test("names each state in its legend, read without JavaScript", async () => {
    const legend =
      /aria-label="Legend".*?<\/ul>/s.exec(await html(JULY))?.[0] ?? ""
    for (const state of [
      "Complete",
      "Recent",
      "Incomplete",
      "Stuck",
      "Not yet listed",
    ])
      expect(text(legend)).toContain(state)
  })

  test("leaves the days before IDX's first blank", async () => {
    expect(await html(JULY)).not.toContain("2 July 2023")
  })
})

describe("the backfill", () => {
  test("shows how many older days are complete while some are left", async () => {
    const shown = await html(TWO_YEARS)
    expect(text(shown)).toContain("2 of 4 older days complete")
    expect(shown).toContain('role="progressbar"')
  })

  test("is gone when no older day is left", async () => {
    const shown = await html({ ...TWO_YEARS, backfillLeft: 0 })
    expect(shown).not.toContain("Backfill")
    expect(shown).not.toContain("progressbar")
  })
})

describe("the months of every disclosure day", () => {
  let container: HTMLElement
  let root: Root

  beforeEach(() => {
    container = document.body.appendChild(document.createElement("div"))
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
  })

  const mount = (
    readDay: ReadDisclosureDay = answer,
    readAt = "2026-01-02T03:00:00.000Z",
    coverage = TWO_YEARS
  ) =>
    act(async () =>
      root.render(
        <DisclosureAllDaysCard
          coverage={coverage}
          readAt={readAt}
          readDay={readDay}
        />
      )
    )

  const button = (name: string | RegExp) => {
    const found = [...container.querySelectorAll("button")].find((each) => {
      const label = each.getAttribute("aria-label") ?? each.textContent
      return typeof name === "string" ? label === name : name.test(label)
    })
    if (found === undefined) throw new Error(`No button ${String(name)}`)
    return found
  }
  const press = (name: string | RegExp) => act(async () => button(name).click())
  const region = (name: string) =>
    [...container.querySelectorAll("section")].find((section) => {
      const id = section.getAttribute("aria-labelledby")
      return id !== null && document.getElementById(id)?.textContent === name
    })

  test("are named with their counts, newest year first", async () => {
    await mount()
    expect(
      [...container.querySelectorAll("h3")].map((each) => each.textContent)
    ).toEqual(["2026", "2025"])
    const labels = [...container.querySelectorAll("button")].map((each) =>
      each.getAttribute("aria-label")
    )
    expect(labels).toEqual([
      "January 2026: 0 of 2 days complete, 1 recent, 1 not yet listed",
      "December 2025: 2 of 4 days complete, 1 incomplete, 1 not yet listed",
    ])
  })

  // A cell shows its month, for a phone, and its figures.
  const cell = (name: RegExp) => {
    const shown = button(name)
    return {
      text: text(shown.innerHTML).trim(),
      states: [...shown.querySelectorAll<HTMLElement>("[data-state]")].map(
        (mark) => mark.dataset["state"]
      ),
    }
  }

  test("show a year's complete count, and the days complete of each month", async () => {
    await mount()
    expect(text(region("2025")?.innerHTML ?? "")).toContain(
      "2 of 4 days complete"
    )
    expect(cell(/^December 2025/).text).toBe("Dec 2/4")
    expect(cell(/^January 2026/).text).toBe("Jan 0/2")
  })

  test("name a stuck day, and count it first", async () => {
    const stuck = {
      ...TWO_YEARS,
      stuck: 1,
      months: [
        {
          month: "2025-12",
          days: [
            day("2025-12-01", "complete"),
            day("2025-12-02", "stuck", 3, 2),
            day("2025-12-03", "incomplete", 2),
          ],
        },
      ],
    } satisfies DisclosureCoverage
    await mount(answer, undefined, stuck)
    expect(container.textContent).toContain(
      "2 days complete, 1 recent, 1 stuck, 1 incomplete, 2 not yet listed."
    )
    await press("December 2025: 1 of 3 days complete, 1 stuck, 1 incomplete")
    expect(
      cell(/^2 December 2025: Stuck \(3 attachments wait, 2 stuck\)$/).states
    ).toEqual(["stuck"])
  })

  test("open a stuck day to what is stuck of it", async () => {
    await mount(
      () =>
        Effect.succeed({
          ...DETAIL,
          state: "stuck",
          stuckAttachments: 2,
          unlisted: {
            since: "2025-12-20T03:00:00.000Z",
            days: 12,
            last: "2026-01-01T03:00:00.000Z",
            message: "IDX answered 500",
          },
        }),
      undefined,
      TWO_YEARS
    )
    await press(/^December 2025/)
    await press(/^3 December 2025/)
    const detail = text(region("3 December 2025")?.innerHTML ?? "")
    expect(detail).toMatch(
      /Stuck\s+No run could list it since Dec 20, 2025, 10:00 WIB: IDX answered 500/
    )
    expect(detail).toMatch(/Waiting 3 , 2 stuck/)
  })

  test("open a day unlisted since the first day kept to how long at least", async () => {
    await mount(
      () =>
        Effect.succeed({
          ...DETAIL,
          state: "stuck",
          unlisted: {
            since: null,
            days: 28,
            last: "2026-01-01T03:00:00.000Z",
            message: "IDX answered 500",
          },
        }),
      undefined,
      TWO_YEARS
    )
    await press(/^December 2025/)
    await press(/^3 December 2025/)
    expect(text(region("3 December 2025")?.innerHTML ?? "")).toContain(
      "No run could list it for at least 28 days: IDX answered 500"
    )
  })

  test("show a complete month's days alone", async () => {
    await mount(answer, undefined, {
      ...TWO_YEARS,
      months: [
        {
          month: "2025-12",
          days: [
            day("2025-12-01", "complete"),
            day("2025-12-02", "complete"),
            day("2025-12-03", "complete"),
          ],
        },
      ],
    })
    expect(cell(/^December 2025/)).toEqual({
      text: "Dec 3",
      states: ["complete"],
    })
  })

  // The recent days start on 2 December.
  test.each<
    [
      string,
      ReadonlyArray<DisclosureCoverageState>,
      DisclosureCoverageState,
      string,
    ]
  >([
    [
      "every day not yet listed",
      ["not-listed", "not-listed"],
      "not-listed",
      "0/2",
    ],
    [
      "an incomplete day among recent",
      ["incomplete", "recent", "recent"],
      "incomplete",
      "0/3",
    ],
    [
      "an older day not yet listed beside complete",
      ["not-listed", "complete"],
      "incomplete",
      "1/2",
    ],
    ["recent days beside complete", ["complete", "recent"], "recent", "1/2"],
    [
      "a recent day no run has listed",
      ["complete", "recent", "not-listed"],
      "recent",
      "1/3",
    ],
    [
      "only complete and a recent day no run has listed",
      ["complete", "not-listed"],
      "recent",
      "1/2",
    ],
    [
      "a stuck day among the others",
      ["complete", "incomplete", "stuck", "recent"],
      "stuck",
      "1/4",
    ],
  ])("are marked by their worst day: %s", async (_, states, worst, figures) => {
    await mount(answer, undefined, {
      ...TWO_YEARS,
      recentFrom: WibDate.make("2025-12-02"),
      months: [
        {
          month: "2025-12",
          days: states.map((state, index) =>
            day(`2025-12-0${index + 1}`, state)
          ),
        },
      ],
    })
    expect(cell(/^December 2025/)).toEqual({
      text: `Dec ${figures}`,
      states: [worst],
    })
  })

  test("follow their days when the page is read again", async () => {
    await mount()
    expect(cell(/^December 2025/).text).toBe("Dec 2/4")
    const [december, january] = TWO_YEARS.months
    if (december === undefined || january === undefined) throw new Error()
    await mount(answer, "2026-01-02T03:15:00.000Z", {
      ...TWO_YEARS,
      months: [
        {
          month: "2025-12",
          days: december.days.map((each) =>
            each === null ? null : { ...each, state: "complete" as const }
          ),
        },
        january,
      ],
    })
    expect(cell(/^December 2025/)).toEqual({
      text: "Dec 4",
      states: ["complete"],
    })
  })

  test("open their days under their year, one month at a time", async () => {
    await mount()
    await press(/^December 2025/)
    expect(button(/^December 2025/).getAttribute("aria-pressed")).toBe("true")
    expect(region("December 2025")).toBeDefined()
    expect(region("2025")?.contains(region("December 2025") ?? null)).toBe(true)
    expect(
      button("3 December 2025: Incomplete (2 attachments wait)").title
    ).toBe("3 December 2025: Incomplete (2 attachments wait)")
    button("1 December 2025: Complete")
    button("4 December 2025: Not yet listed")

    await press(/^January 2026/)
    expect(region("December 2025")).toBeUndefined()
    button("1 January 2026: Recent (3 attachments wait)")

    await press(/^January 2026/)
    expect(region("January 2026")).toBeUndefined()
  })

  test("close their days when another month opens, and forget the open day", async () => {
    await mount()
    await press(/^December 2025/)
    await press(/^3 December 2025/)
    await press(/^January 2026/)
    expect(button(/^December 2025/).getAttribute("aria-pressed")).toBe("false")
    expect(region("3 December 2025")).toBeUndefined()
    await press(/^December 2025/)
    expect(region("December 2025")).toBeDefined()
    expect(region("3 December 2025")).toBeUndefined()
    expect(container.textContent).toContain(
      "Choose a day to see what it holds."
    )
  })

  test("open a day to what it holds, waits for and lacks", async () => {
    const readDay = vi.fn<ReadDisclosureDay>(answer)
    await mount(readDay)
    await press(/^December 2025/)
    expect(readDay).not.toHaveBeenCalled()
    await press(/^3 December 2025/)
    expect(readDay).toHaveBeenCalledExactlyOnceWith("2025-12-03")
    const detail = text(region("3 December 2025")?.innerHTML ?? "")
    for (const shown of [
      "Incomplete",
      "Disclosures 120",
      "Attachments stored 240",
      "Waiting 3",
      "Unavailable 1",
      "Last listed Dec 04, 2025, 03:00 WIB",
      "Completed —",
      "/StaticData/a.pdf",
      "IDX answered 503",
      "/StaticData/b.pdf",
      "The first 2 of 3 attachments.",
      "/StaticData/gone.pdf",
      "IDX answered 404",
    ])
      expect(detail).toContain(shown)

    await press(/^3 December 2025/)
    expect(region("3 December 2025")).toBeUndefined()
  })

  test("say why a waiting attachment couldn't be stored, beside its failed downloads", async () => {
    const row = {
      disclosure: DisclosureKey.make("20251203090000-A/1"),
      storageFirstFailedAt: "2025-12-05T03:00:00.000Z",
      storageError: "The bucket's put failed",
    }
    await mount((date) =>
      Effect.succeed({
        ...DETAIL,
        date,
        waitingAttachments: [
          {
            ...row,
            path: "/both.pdf",
            firstFailedAt: "2025-12-04T03:00:00.000Z",
            lastError: "IDX answered 503",
          },
          {
            ...row,
            path: "/refused.pdf",
            firstFailedAt: null,
            lastError: null,
          },
        ],
      })
    )
    await press(/^December 2025/)
    await press(/^3 December 2025/)

    const items = [
      ...(region("3 December 2025")?.querySelectorAll(
        'ul[aria-label="Waiting attachments"] > li'
      ) ?? []),
    ].map(({ textContent }) => textContent)
    const refused =
      "Not stored: The bucket's put failed, failing since Dec 05, 2025, 10:00 WIB"
    expect(items[0]).toContain("IDX answered 503, failing since Dec 04, 2025")
    expect(items[0]).toContain(refused)
    expect(items[1]).toContain(refused)
    expect(items[1]).not.toContain("Waits to be downloaded")
  })

  test("show only the last day opened, however its reads end", async () => {
    const slow = Effect.runSync(Deferred.make<DisclosureDayDetail>())
    await mount((date) =>
      date === "2025-12-01"
        ? Deferred.await(slow)
        : Effect.succeed({ ...DETAIL, date, disclosures: 7 })
    )
    await press(/^December 2025/)
    await press(/^1 December 2025/)
    expect(
      region("1 December 2025")?.querySelector('[role="status"]')
    ).not.toBe(null)
    await press(/^2 December 2025/)
    await act(async () => {
      Effect.runSync(Deferred.succeed(slow, { ...DETAIL, disclosures: 999 }))
    })
    expect(region("1 December 2025")).toBeUndefined()
    expect(text(region("2 December 2025")?.innerHTML ?? "")).toContain(
      "Disclosures 7"
    )
    expect(container.textContent).not.toContain("999")
  })

  test("say when a day couldn't be read, and read it again", async () => {
    let fails = true
    await mount((date) => (fails ? Effect.die("down") : answer(date)))
    await press(/^December 2025/)
    await press(/^3 December 2025/)
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn't read this day."
    )
    fails = false
    await press("Read again")
    expect(container.querySelector('[role="alert"]')).toBe(null)
    expect(text(region("3 December 2025")?.innerHTML ?? "")).toContain(
      "Disclosures 120"
    )
  })

  test("sign in again when the session ended before a day was read", async () => {
    const assign = sentTo()
    await mount(() => loadServerFn(endedSession))
    await press(/^December 2025/)
    await press(/^3 December 2025/)
    expect(assign).toHaveBeenCalledWith(expect.stringMatching(SIGN_IN))
  })

  test("keep an open day when the page is read again, and read it again", async () => {
    const readDay = vi.fn<ReadDisclosureDay>(answer)
    await mount(readDay)
    await press(/^December 2025/)
    await press(/^3 December 2025/)
    const again = Effect.runSync(Deferred.make<DisclosureDayDetail>())
    readDay.mockImplementation(() => Deferred.await(again))
    await mount(readDay, "2026-01-02T03:15:00.000Z")
    // Its old figures stay until the new ones are read.
    expect(readDay).toHaveBeenCalledTimes(2)
    expect(text(region("3 December 2025")?.innerHTML ?? "")).toContain(
      "Disclosures 120"
    )
    await act(async () => {
      Effect.runSync(Deferred.succeed(again, { ...DETAIL, disclosures: 121 }))
    })
    expect(text(region("3 December 2025")?.innerHTML ?? "")).toContain(
      "Disclosures 121"
    )
  })

  test("let a slow read of an open day end, then read it once more for the refreshes it missed", async () => {
    const readDay = vi.fn<ReadDisclosureDay>(answer)
    await mount(readDay)
    await press(/^December 2025/)
    await press(/^3 December 2025/)
    const slow = Effect.runSync(Deferred.make<DisclosureDayDetail>())
    readDay.mockImplementationOnce(() => Deferred.await(slow))
    for (const second of ["05", "10", "15"])
      await mount(readDay, `2026-01-02T03:00:${second}.000Z`)
    expect(readDay).toHaveBeenCalledTimes(2)
    readDay.mockReturnValueOnce(Effect.succeed({ ...DETAIL, disclosures: 122 }))
    await act(async () => {
      Effect.runSync(Deferred.succeed(slow, { ...DETAIL, disclosures: 121 }))
    })
    expect(readDay).toHaveBeenCalledTimes(3)
    expect(text(region("3 December 2025")?.innerHTML ?? "")).toContain(
      "Disclosures 122"
    )
  })

  test("keep an open day's figures when a refresh of it fails, quietly, and try again", async () => {
    vi.useFakeTimers()
    try {
      const readDay = vi.fn<ReadDisclosureDay>(answer)
      await mount(readDay)
      await press(/^December 2025/)
      await press(/^3 December 2025/)
      readDay.mockReturnValueOnce(Effect.die("down"))
      await mount(readDay, "2026-01-02T03:15:00.000Z")
      expect(container.querySelector('[role="alert"]')).toBe(null)
      expect(text(region("3 December 2025")?.innerHTML ?? "")).toContain(
        "Disclosures 120"
      )
      readDay.mockReturnValueOnce(
        Effect.succeed({ ...DETAIL, disclosures: 121 })
      )
      await act(() => vi.advanceTimersByTimeAsync(5_100))
      expect(text(region("3 December 2025")?.innerHTML ?? "")).toContain(
        "Disclosures 121"
      )
      await act(() => vi.advanceTimersByTimeAsync(60_000))
      expect(readDay).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  test("keep the focus on the day when the page's refresh reads one that had failed", async () => {
    const readDay = vi.fn<ReadDisclosureDay>(answer)
    readDay.mockReturnValueOnce(Effect.die("down"))
    await mount(readDay)
    await press(/^December 2025/)
    await press(/^3 December 2025/)
    const again = [...container.querySelectorAll("button")].find(
      (each) => each.textContent === "Read again"
    )
    again?.focus()
    await mount(readDay, "2026-01-02T03:15:00.000Z")
    expect(container.querySelector('[role="alert"]')).toBe(null)
    expect(document.activeElement).toBe(region("3 December 2025"))
  })
})
