// @vitest-environment happy-dom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { InvestorHarborPage } from "@/components/investor-harbor/investor-harbor"
import type { Layout } from "@/lib/investor-harbor-layout"

import { mountAt } from "../../support/render-at"
import { prefersReducedMotion } from "./motion"
import { viewOf } from "./reads/reads"

// The securities accounts under an above-5% holder's row (spec
// apinrdw/kumora#1053, "Holder rows"), from production reads of GOTO, BBCA,
// BBRI and PT Dwimuria.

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

const mount = (name: Parameters<typeof viewOf>[0]) =>
  mountAt(root, "/investor-harbor", () => (
    <InvestorHarborPage
      map={viewOf(name)}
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

// The row whose text starts with `start`.
const row = (start: string) => {
  const found = [...holders().querySelectorAll("ol > li")].find((li) =>
    textOf(li).startsWith(start)
  )
  if (!found) throw new Error(`no row ${start}`)
  return found
}

// A row's account lines, each as read.
const accountsOf = (li: Element) =>
  [...li.querySelectorAll('ul[aria-label="Securities accounts"] > li')].map(
    textOf
  )

const allSecuritiesAccounts = () => [
  ...holders().querySelectorAll('ul[aria-label="Securities accounts"] > li'),
]

describe("The securities account lines around a stock", () => {
  test("list GOTO's above-5% holders' accounts in it, a broker's code in a chip", async () => {
    await mount("goto")
    expect(accountsOf(row("7.65% SVF GT SUBCO"))).toEqual([
      "BUT DEUTSCHE BANK AG 91.1 B shares",
    ])
    expect(accountsOf(row("7.43% TAOBAO"))).toEqual([
      "CITIBANK, N. A 88.53 B shares",
    ])
    expect(accountsOf(row("7.13% PT GOTO GOJEK TOKOPEDIA TBK"))).toEqual([
      "KI CIPTADANA SEKURITAS ASIA 84.87 B shares",
    ])
    expect(allSecuritiesAccounts()).toHaveLength(3)
  })

  test("give the broker's code alone a chip, and name no kind of custodian", async () => {
    await mount("goto")
    const [ki] = row("7.13% PT GOTO GOJEK TOKOPEDIA TBK").querySelectorAll(
      'ul[aria-label="Securities accounts"] > li'
    )
    expect(textOf(ki?.firstElementChild)).toBe("KI")
    expect(textOf(holders())).not.toMatch(/Broker|Custodian bank/)
    const [deutsche] = row("7.65% SVF GT SUBCO").querySelectorAll(
      'ul[aria-label="Securities accounts"] > li'
    )
    expect(textOf(deutsche?.firstElementChild)).toBe("BUT DEUTSCHE BANK AG")
  })

  test("point at their custodian's node", async () => {
    await mount("goto")
    expect(
      allSecuritiesAccounts().map((li) => li.getAttribute("data-points"))
    ).toEqual([
      "custodian:NAME:AG BANK BUT DEUTSCHE",
      "custodian:NAME:A CITIBANK N",
      "custodian:KI",
    ])
  })

  test.for(["bbca", "bbri"] as const)(
    "show none for %s, which has no above-5% holder",
    async (name) => {
      await mount(name)
      expect(rows().length).toBeGreaterThan(1)
      expect(allSecuritiesAccounts()).toEqual([])
    }
  )
})

describe("The securities account lines around a holder", () => {
  test("list each above-5% stock's accounts in that stock, most shares first", async () => {
    await mount("dwimuria")
    expect(accountsOf(row("10.24% SSIA"))).toEqual([
      "SQ BCA SEKURITAS 320.59 M shares",
      "BB VERDHANA SEKURITAS INDONESIA 81.86 M shares",
      "CC MANDIRI SEKURITAS 79.55 M shares",
    ])
    expect(accountsOf(row("7.45% TOWR"))).toEqual([
      "SQ BCA SEKURITAS 4.4 B shares",
    ])
    expect(allSecuritiesAccounts()).toHaveLength(4)
  })
})
