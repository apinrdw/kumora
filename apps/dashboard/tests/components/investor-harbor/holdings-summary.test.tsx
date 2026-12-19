// @vitest-environment happy-dom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { InvestorHarborPage } from "@/components/investor-harbor/investor-harbor"
import type { InvestorHarborView } from "@/lib/investor-harbor"

import { mountAt } from "../../support/render-at"
import { viewOf } from "./reads/reads"

// The Holdings summary (spec apinrdw/kumora#1053, "Holdings summary"): the
// side panel's lead around a holder or a custodian, from production reads
// of 17 Dec 2026. Its figures are worked out from the raw reads by hand:
// shares × the day's close, summed.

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

// What the summary shows: its figures term by term, its ranked stakes and
// its lines, as the reader meets them.
const summaryOf = async (map: InvestorHarborView) => {
  await mountAt(root, "/investor-harbor", () => (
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
  const panel = host.querySelector("[data-scroll-restoration-id]")
  const section = [...(panel?.querySelectorAll("h3") ?? [])]
    .find((h) => textOf(h) === "Holdings summary")
    ?.closest("section")
  return {
    first: textOf(panel?.querySelector("h3")),
    figures: [...(section?.querySelectorAll("dl > div") ?? [])].map((term) =>
      [...term.children].map(textOf)
    ),
    ranked: [...(section?.querySelectorAll("ol li") ?? [])].map((row) =>
      [...row.children].map(textOf).join(" ")
    ),
    lines: [...(section?.querySelectorAll(":scope > p") ?? [])].map(textOf),
  }
}

describe("The Holdings summary", () => {
  test("leads a holder's panel with its value held, its stocks and its largest stakes by value", async () => {
    const summary = await summaryOf(viewOf("dwimuria"))
    expect(summary.first).toBe("Holdings summary")
    expect(summary.figures).toEqual([
      ["Value held", "Rp382,638.03 B", "At the close of 17 Dec 2026"],
      ["Stocks", "6", "2 at 5% and above"],
      ["Largest stake", "54.94%", "BBCA"],
    ])
    expect(summary.ranked).toEqual([
      "1 BBCA BANK CENTRAL ASIA Tbk Rp379,287.72 B",
      "2 TOWR SARANA MENARA NUSANTARA Tbk, PT Rp1,496.42 B",
      "3 BELI GLOBAL DIGITAL NIAGA Tbk Rp1,096.23 B",
    ])
    expect(summary.lines).toEqual(["Its stakes in both bands."])
  })

  test("leads a custodian's panel with the above-5% holders holding through it, by value, and counts those with no close", async () => {
    const summary = await summaryOf(viewOf("bcaSekuritas"))
    expect(summary.first).toBe("Holdings summary")
    expect(summary.figures).toEqual([
      ["Value through it", "Rp50,348.24 B", "At the close of 17 Dec 2026"],
      ["Stocks", "58", "72 holders"],
      ["Holdings", "77", "Holder-and-stock pairs"],
    ])
    expect(summary.ranked).toEqual([
      "1 PT TOP INVESTMENT INDONESIA TPIA Rp15,572.08 B",
      "2 FIRST RESOURCES LIMITED ANJT Rp3,941.09 B",
      "3 PT ECO ENERGI PERKASA PACK Rp3,831.95 B",
    ])
    expect(summary.lines).toEqual([
      "The above-5% holders holding through it.",
      "11 of 77 holdings have no value: BATA, BTEL, FASW, GMCW, META, OCAP, and SURE have no close on 17 Dec 2026.",
    ])
  })
})
