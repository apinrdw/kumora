// @vitest-environment happy-dom
import { Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { InvestorHarborPage } from "@/components/investor-harbor/investor-harbor"
import {
  investorHarborView,
  type InvestorHarborView,
} from "@/lib/investor-harbor"
import type { Layout } from "@/lib/investor-harbor-layout"

import { mountAt } from "../../support/render-at"
import { prefersReducedMotion } from "./motion"
import { readOf, viewOf } from "./reads/reads"

// The Holders section's ranked rows (spec apinrdw/kumora#1053, "Holder
// rows"), from production reads of GOTO, BBCA and PT Dwimuria.

const mocks = vi.hoisted((): { layout: Layout | undefined } => ({
  layout: undefined,
}))

vi.mock("@/components/investor-harbor/use-investor-harbor-layout", () => ({
  useInvestorHarborLayout: () => mocks.layout,
}))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let root: Root
let host: HTMLElement
beforeEach(() => {
  prefersReducedMotion(true)
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const mount = (name: Parameters<typeof viewOf>[0] | InvestorHarborView) =>
  mountAt(root, "/investor-harbor", () => (
    <InvestorHarborPage
      map={typeof name === "string" ? viewOf(name) : name}
      list={{ _tag: "Loading" }}
      onRefocus={() => undefined}
      showOffList
      onShowOffList={() => undefined}
      showOwners
      onShowOwners={() => undefined}
    />
  ))

// Its words as read, each element's apart from the next.
const textOf = (el: Element | null | undefined) => {
  if (!el) return ""
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const words: Array<string> = []
  while (walker.nextNode()) words.push(walker.currentNode.textContent ?? "")
  return words.join(" ").replaceAll(/\s+/g, " ").trim()
}

const holders = () => {
  const heading = [...host.querySelectorAll("h3")].find(
    // A holder's are its stocks.
    (h) => ["Holders", "Stocks it holds"].includes(textOf(h))
  )
  const section = heading?.closest("section")
  if (!section) throw new Error("no Holders section")
  return section
}

const rows = () => [...holders().querySelectorAll("ol > li")].map(textOf)

// Each row's stake, the % it leads with.
const stakes = () =>
  rows().map((row) => Number(/^([\d.]+)%/.exec(row)?.[1] ?? Number.NaN))

describe("The Holders section around a stock", () => {
  test("ranks GOTO's holders by stake, both bands as one list", async () => {
    await mount("goto")
    const ranked = stakes().slice(0, -1)
    expect(ranked).toHaveLength(19)
    expect(ranked).toEqual([...ranked].sort((a, b) => b - a))
    expect(rows().slice(0, 4)).toEqual([
      "7.65% SVF GT SUBCO (SINGAPORE) PTE. LTD. 5% and above Rp2,095.35 B Foreign · Others · in 1 stock · 91.1 B shares · Unchanged BUT DEUTSCHE BANK AG 91.1 B shares",
      "7.43% TAOBAO CHINA HOLDING LIMITED 5% and above Rp2,036.22 B Foreign · Corporate · in 1 stock · 88.53 B shares · Unchanged CITIBANK, N. A 88.53 B shares",
      expect.stringMatching(
        /^7\.13% PT GOTO GOJEK TOKOPEDIA TBK 5% and above Rp1,952\.01 B Local · Corporate · in 2 stocks · 84\.87 B shares · Up ▲ 0\.04% naik ▲ 4,700,000 naik lots KI CIPTADANA SEKURITAS ASIA 84\.87 B shares$/
      ),
      expect.stringMatching(
        /^3\.32% MORGAN STANLEY AND CO INTERNATIONAL PLC Rp909\.96 B Foreign · Corporate · in 11 stocks · 39\.56 B shares · Down ▼ 0\.47% turun ▼ 55,976,012 turun lots$/
      ),
    ])
  })

  test("tags only the above-5% holders", async () => {
    await mount("goto")
    const tagged = rows().filter((row) => row.includes("5% and above"))
    expect(tagged.map((row) => /^[\d.]+%/.exec(row)?.[0])).toEqual([
      "7.65%",
      "7.43%",
      "7.13%",
    ])
  })

  test("ends in an Under 1% row, with no value", async () => {
    await mount("goto")
    expect(rows().at(-1)).toBe(
      "48.08% Under 1% What no ≥1% holder holds. The reports list no one in it."
    )
  })

  test("ends GOTO's with no above-1% month in what's not broken down below 5%, never Under 1%", async () => {
    await mount(
      Effect.runSync(
        investorHarborView({ ...readOf("goto"), month: undefined })
      )
    )
    expect(rows().at(-1)).toBe(
      "77.79% Not broken down below 5% What no above-5% holder holds. With no above-1% month read, it may hold ≥1% holders."
    )
  })

  test("ends GOTO's with bands summing to 106% in a rest not known", async () => {
    const read = readOf("goto")
    await mount(
      Effect.runSync(
        investorHarborView({
          ...read,
          links: read.links.map((link) => ({
            ...link,
            percentageHundredths: link.band === "5%" ? 3000 : 100,
          })),
        })
      )
    )
    expect(rows().at(-1)).toBe(
      "Rest not known Its reports' stakes sum to 106.00%, past its listed shares, as their periods overlap."
    )
  })

  test("leads BBCA's with its 54.94% holder, untagged in the 1% to 5% band", async () => {
    await mount("bbca")
    expect(rows()).toEqual([
      expect.stringMatching(
        /^54\.94% PT DWIMURIA INVESTAMA ANDALAN Rp379,287\.72 B Local · Corporate · in 6 stocks · 67\.73 B shares · /
      ),
      expect.stringMatching(
        /^1\.15% ANTHONI SALIM Rp7,931\.32 B Local · Individual/
      ),
      expect.stringMatching(/^1\.07% PT TRICIPTA MANDHALA GUMILANG /),
      expect.stringMatching(/^1\.02% PT CATURGUWIRATNA SUMAPALA /),
      "41.82% Under 1% What no ≥1% holder holds. The reports list no one in it.",
    ])
  })

  test("counts the holders under its heading", async () => {
    await mount("goto")
    expect(textOf(holders().querySelector("h3")?.parentElement)).toBe(
      "Holders 19 holders at 1% or more"
    )
  })
})

describe("The Holders section around a holder", () => {
  test("ranks its stocks by stake in the same shape, with no Under 1% row", async () => {
    await mount("dwimuria")
    expect(rows()).toEqual([
      expect.stringMatching(
        /^54\.94% BBCA BANK CENTRAL ASIA Tbk Rp379,287\.72 B Local · Corporate · 67\.73 B shares · Unchanged$/
      ),
      expect.stringMatching(
        /^10\.24% SSIA SURYA SEMESTA INTERNUSA Tbk, PT 5% and above Rp494\.05 B Local · Corporate · 482 M shares · Unchanged SQ BCA SEKURITAS 320\.59 M shares BB VERDHANA SEKURITAS INDONESIA 81\.86 M shares CC MANDIRI SEKURITAS 79\.55 M shares$/
      ),
      expect.stringMatching(
        /^7\.45% TOWR SARANA MENARA NUSANTARA Tbk, PT 5% and above /
      ),
      expect.stringMatching(/^4\.76% BELI GLOBAL DIGITAL NIAGA Tbk /),
      expect.stringMatching(/^3\.64% HEAL MEDIKALOKA HERMINA Tbk, PT /),
      expect.stringMatching(/^1\.09% WOOD INTEGRA INDOCABINET Tbk, PT /),
    ])
    expect(textOf(holders().querySelector("h3")?.parentElement)).toBe(
      "Stocks it holds 6 stocks at 1% or more"
    )
  })
})
