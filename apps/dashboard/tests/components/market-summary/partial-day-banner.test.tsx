// @vitest-environment happy-dom
import type { RelayGap } from "@workspace/relay"
import { DateTime } from "effect"
import { renderToString } from "react-dom/server"
import { describe, expect, test } from "vitest"

import { PartialDayBanner } from "@/components/market-summary/partial-day-banner"

// An instant of 2026-11-09 at a WIB clock time.
const at = (time: string) => DateTime.makeUnsafe(`2026-11-09T${time}:00+07:00`)

// The banner as a browser's accessibility tree sees it: its status
// elements and their text.
const statuses = (gaps: ReadonlyArray<RelayGap>) => {
  const container = document.createElement("div")
  container.innerHTML = renderToString(<PartialDayBanner gaps={gaps} />)
  return [...container.querySelectorAll("output, [role=status]")].map(
    (status) => status.textContent ?? ""
  )
}

describe("Market Summary's partial-day banner", () => {
  test("names each relay gap's WIB span, as a status", () => {
    const [banner, ...more] = statuses([
      { from: at("10:05"), to: at("10:20") },
      { from: at("14:00"), to: at("14:31") },
    ])
    expect(more).toEqual([])
    expect(banner).toContain("Partial day")
    expect(banner).toContain(
      "The relay missed 10:05–10:20 WIB and 14:00–14:31 WIB."
    )
    expect(banner).toContain("miss what traded during")
  })

  test("names a gap still open at the seal from its start to the close", () => {
    const [banner] = statuses([{ from: at("15:40") }])
    expect(banner).toContain("The relay missed 15:40 WIB to the close.")
    expect(banner).toContain("during that gap.")
  })

  test("shows nothing on a day with no relay gap", () => {
    expect(statuses([])).toEqual([])
  })
})
