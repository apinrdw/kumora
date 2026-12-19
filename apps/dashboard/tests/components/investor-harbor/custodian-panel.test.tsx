// @vitest-environment happy-dom
import { StockCode } from "@workspace/relay"
import { Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { InvestorHarborPage } from "@/components/investor-harbor/investor-harbor"
import { HolderKey } from "@/domain/holdings"
import {
  investorHarborView,
  type InvestorHarborView,
} from "@/lib/investor-harbor"
import type { InvestorHarborRead } from "@/server/holdings/investor-harbor-schema"

import { mountAt } from "../../support/render-at"
import { readOf, viewOf } from "./reads/reads"

// Around a custodian (spec apinrdw/kumora#1053, story 22): the above-5%
// holders holding through it, ranked by what they hold through it, from BCA
// Sekuritas's production read of 17 Dec 2026. The order is worked out from
// the raw read by hand: each holder's shares through SQ × its stocks' closes,
// summed.

vi.mock("@/components/investor-harbor/use-investor-harbor-layout", () => ({
  useInvestorHarborLayout: () => undefined,
}))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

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

const textOf = (el: Element | null | undefined) =>
  el?.textContent?.replaceAll(/\s+/g, " ").trim()

const mount = (map: InvestorHarborView) =>
  mountAt(root, "/investor-harbor", () => (
    <InvestorHarborPage
      map={map}
      list={{ _tag: "Loading" }}
      onRefocus={() => undefined}
      showOffList
      onShowOffList={() => undefined}
      showOwners
      onShowOwners={() => undefined}
    />
  ))

const sectionOf = (title: string) =>
  [...host.querySelectorAll("h3")]
    .find((h) => textOf(h) === title)
    ?.closest("section")

const TOP = HolderKey.make("INDONESIA INVESTMENT TOP")

// BCA Sekuritas's read, PT Top Investment Indonesia holding ANJT through it
// too: 3,200,000,000 shares at Rp1,225, Rp3,920 B, less than First Resources'
// ANJT alone (Rp3,941.09 B).
const twoStocks = (): InvestorHarborRead => {
  const read = readOf("bcaSekuritas")
  const top = read.custodians.find(
    ({ holder, custodian }) => holder === TOP && custodian === "SQ"
  )
  if (top === undefined) throw new Error("no PT Top Investment through SQ")
  return {
    ...read,
    custodians: [
      ...read.custodians,
      { ...top, code: StockCode.make("ANJT"), shares: 3_200_000_000 },
    ],
  }
}

describe("The Holdings summary around a custodian", () => {
  test("ranks holders by their value through it, a holder of two stocks once", async () => {
    await mount(Effect.runSync(investorHarborView(twoStocks())))
    const ranked = [
      ...(sectionOf("Holdings summary")?.querySelectorAll("ol li") ?? []),
    ].map((row) => [...row.children].map(textOf).join(" "))
    expect(ranked).toEqual([
      "1 PT TOP INVESTMENT INDONESIA ANJT TPIA Rp19,492.08 B",
      "2 FIRST RESOURCES LIMITED ANJT Rp3,941.09 B",
      "3 PT ECO ENERGI PERKASA PACK Rp3,831.95 B",
    ])
  })
})

describe("A custodian's Holders through it", () => {
  test("ranks its holders by their value through it, those with none last", async () => {
    await mount(viewOf("bcaSekuritas"))
    const holders = [
      ...(sectionOf("Holders through it")?.querySelectorAll("tbody th") ?? []),
    ].map(textOf)
    expect(holders).toHaveLength(72)
    expect(holders.slice(0, 4)).toEqual([
      "PT TOP INVESTMENT INDONESIA",
      "FIRST RESOURCES LIMITED",
      "PT ECO ENERGI PERKASA",
      "PT KAWAN LAMA SEJAHTERA",
    ])
    // Their stocks have no close on 17 Dec 2026: most shares first.
    expect(holders.slice(-9)).toEqual([
      "SIAM KRAFT INDUSTRY COMPANY LIMITED",
      "SCGP SOLUTIONS (SINGAPORE) PTE. LTD",
      "DJAJUSMAN SURYOWIJONO",
      "PT SUPER CAPITAL INDONESIA",
      "HARDJANTO A.",
      "Tophams Finance Ltd",
      "Mccloud Investments Ltd",
      "PT Meta Archipelago Hotel",
      "LIEM TJEN HUNG",
    ])
  })
})

describe("A custodian holding for no one", () => {
  test("says so, and offers a search, never another day", async () => {
    const read = readOf("bcaSekuritas")
    await mount(
      Effect.runSync(
        investorHarborView({ ...read, links: [], custodians: [], offList: [] })
      )
    )
    const text = textOf(host)
    expect(text).toContain("Nothing held through BCA SEKURITAS on 17 Dec 2026")
    expect(text).toContain(
      "No securities account on the day's above-5% report is at BCA SEKURITAS. Search a stock or holder."
    )
    expect(text).not.toMatch(/another day|pick/i)
  })
})
