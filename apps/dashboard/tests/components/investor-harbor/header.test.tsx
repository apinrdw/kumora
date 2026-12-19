// @vitest-environment happy-dom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { InvestorHarborPage } from "@/components/investor-harbor/investor-harbor"
import type { InvestorHarborView } from "@/lib/investor-harbor"

import { mountAt } from "../../support/render-at"
import { viewOf } from "./reads/reads"

vi.mock("@/components/investor-harbor/use-investor-harbor-layout", () => ({
  useInvestorHarborLayout: () => undefined,
}))

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const page = (map: InvestorHarborView) => () => (
  <InvestorHarborPage
    map={map}
    list={{ _tag: "Loading" }}
    onRefocus={() => undefined}
    showOffList
    onShowOffList={() => undefined}
    showOwners
    onShowOwners={() => undefined}
  />
)

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

const mount = (map: InvestorHarborView) =>
  mountAt(root, "/investor-harbor", page(map))

const headerOf = async (map: InvestorHarborView) => {
  await mount(map)
  const header = host.querySelector("header")
  const text = (of: Element | null | undefined) =>
    of?.textContent?.replace(/\s+/g, " ").trim()
  // A link's name, which a phone's shorter text leaves the same.
  const name = (of: Element) => of.getAttribute("aria-label") ?? text(of)
  return {
    title: text(header?.querySelector("h1")),
    kind: text(header?.querySelector("h1")?.nextElementSibling),
    asOf: [...(header?.querySelectorAll('[aria-label="As of"] li') ?? [])].map(
      text
    ),
    // The header's search and links, in their order.
    tools: [
      ...(header?.querySelectorAll('[role="combobox"], a[href]') ?? []),
    ].map((each) =>
      each.matches("a")
        ? `${name(each)} ${each.getAttribute("href")}`
        : "search"
    ),
    links: [...host.querySelectorAll("a")].map(name),
  }
}

describe("Investor Harbor's header", () => {
  test("names a stock at title size, with its bands' as-of days, its search and its own page", async () => {
    const { links, ...header } = await headerOf(viewOf("bbca"))
    expect(header).toEqual({
      title: "BBCA",
      kind: "BANK CENTRAL ASIA Tbk",
      asOf: ["5% and above · 17 Dec 2026", "1% to 5% · Nov 2026"],
      tools: ["search", "Open stock page /stocks/BBCA"],
    })
    // The header's alone, not the side panel's too.
    expect(links.filter((each) => each === "Open stock page")).toHaveLength(1)
  })

  test("names a holder, with no stock page", async () => {
    const header = await headerOf(viewOf("dwimuria"))
    expect(header.title).toBe("PT DWIMURIA INVESTAMA ANDALAN")
    expect(header.asOf).toEqual([
      "5% and above · 17 Dec 2026",
      "1% to 5% · Nov 2026",
    ])
    expect(header.tools).toEqual(["search"])
    expect(header.links).not.toContain("Open stock page")
  })

  test("names a custodian by its broker code, its book's 5% band's day alone", async () => {
    const header = await headerOf(viewOf("bcaSekuritas"))
    expect(header.title).toBe("BCA SEKURITAS")
    expect(header.kind).toBe("Custodian · SQ")
    expect(header.asOf).toEqual(["5% and above · 17 Dec 2026"])
    expect(header.tools).toEqual(["search"])
  })

  test("with no map, heads the page with the same as-of strip", async () => {
    const { day, month } = viewOf("bbca")
    const header = await headerOf({ day, month, focus: undefined })
    expect(header.title).toBe("Investor Harbor")
    expect(header.asOf).toEqual([
      "5% and above · 17 Dec 2026",
      "1% to 5% · Nov 2026",
    ])
    const none = await headerOf({ day, month: undefined, focus: undefined })
    expect(none.asOf).toEqual([
      "5% and above · 17 Dec 2026",
      "1% to 5% · no above-1% report on or before it",
    ])
  })
})

describe("Investor Harbor's header search", () => {
  test("takes `/` while the map is drawn", async () => {
    await mount(viewOf("goto"))
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "/", bubbles: true })
      )
    })
    expect(document.activeElement?.closest("header")).not.toBeNull()
    expect(document.activeElement?.getAttribute("role")).toBe("combobox")
  })
})
