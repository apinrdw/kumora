// @vitest-environment happy-dom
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

import { mountAt } from "../../support/render-at"
import { readOf, viewOf } from "./reads/reads"

// The Control bar that leads the side panel around a stock (spec
// apinrdw/kumora#1053, "Control bar"), from production reads.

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

const textOf = (of: Element | null | undefined) =>
  of?.textContent?.replaceAll(/\s+/g, " ").trim()

// The Control bar's section: its segments, in order, and its lines.
const controlBar = async (map: InvestorHarborView) => {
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
  const heading = [
    ...host.querySelectorAll("[data-scroll-restoration-id] h3"),
  ].find((h) => textOf(h) === "Control bar")
  const section = heading?.closest("section")
  const items = [
    ...(section?.querySelectorAll<HTMLElement>('[aria-label="Segments"] li') ??
      []),
  ]
  const axis = section?.querySelector(":scope > [aria-hidden]")
  return {
    segments: items.map(textOf),
    // Each segment's flex weight: its width's share of the track.
    weights: items.map((li) => Number(li.style.flexGrow)),
    axis: [...(axis?.children ?? [])].map(textOf),
    // Each segment's own classes: a padding there would widen it past its
    // share.
    padded: items.filter((li) => /(^|\s)p[xlr]?-/.test(li.className)),
    lines: [...(section?.querySelectorAll("p") ?? [])].map(textOf),
    aside: textOf(heading?.nextElementSibling),
  }
}

const percents = (segments: ReadonlyArray<string | undefined>) =>
  segments.map((segment) => Number(/([\d.]+)%$/.exec(segment ?? "")?.[1]))

// Each segment's width as the axis reads it, % of listed shares: its share
// of the track times what the track's end stands for.
const drawn = ({
  weights,
  axis,
}: {
  weights: ReadonlyArray<number>
  axis: ReadonlyArray<string | undefined>
}) => {
  const end = Number(/^([\d.]+)%/.exec(axis.at(-1) ?? "")?.[1])
  const sum = weights.reduce((total, weight) => total + weight, 0)
  return weights.map((weight) => (weight / sum) * end)
}

// GOTO's read with no above-1% month: only its 5% band is read.
const gotoNoMonth = () =>
  Effect.runSync(investorHarborView({ ...readOf("goto"), month: undefined }))

// GOTO's read with each above-5% holder at 30% and each of the 1% to 5%
// band at 1%: the bands sum to 106%, as overlapping reports can.
const gotoOver = () => {
  const read = readOf("goto")
  return Effect.runSync(
    investorHarborView({
      ...read,
      links: read.links.map((link) => ({
        ...link,
        percentageHundredths: link.band === "5%" ? 3000 : 100,
      })),
    })
  )
}

describe("The Control bar", () => {
  test("splits BBCA into PT Dwimuria, the rest of the 1% to 5% band, and Under 1%", async () => {
    const { segments } = await controlBar(viewOf("bbca"))
    expect(segments).toEqual([
      "PT DWIMURIA INVESTAMA ANDALAN 54.94%",
      "Rest of the 1% to 5% band, 3 holders 3.24%",
      "Under 1% 41.82%",
    ])
    expect(
      percents(segments).reduce((sum, figure) => sum + figure, 0)
    ).toBeCloseTo(100, 6)
  })

  test("draws each of BBCA's segments at the size its figure says, on a track of 100%", async () => {
    const bar = await controlBar(viewOf("bbca"))
    expect(bar.axis.at(-1)).toBe("100% of listed shares")
    drawn(bar).forEach((width, i) =>
      expect(width).toBeCloseTo(percents(bar.segments)[i]!, 6)
    )
  })

  test("names what's left of GOTO with no above-1% month not broken down below 5%, never Under 1%", async () => {
    const bar = await controlBar(gotoNoMonth())
    expect(bar.segments).toEqual([
      "SVF GT SUBCO (SINGAPORE) PTE. LTD. 7.65%",
      "TAOBAO CHINA HOLDING LIMITED 7.43%",
      "PT GOTO GOJEK TOKOPEDIA TBK 7.13%",
      "Not broken down below 5% 77.79%",
    ])
    expect(bar.aside).toBe(
      "Above-5% holders 22.21% · Not broken down below 5% 77.79%"
    )
    drawn(bar).forEach((width, i) =>
      expect(width).toBeCloseTo(percents(bar.segments)[i]!, 6)
    )
  })

  test("draws GOTO's bands summing to 106% at the size each figure says, and says they overlap", async () => {
    const bar = await controlBar(gotoOver())
    expect(bar.segments.at(-1)).toBe(
      "Rest of the 1% to 5% band, 16 holders 16.00%"
    )
    expect(bar.aside).toBe("≥1% holders 106.00% · past 100%")
    expect(bar.axis.at(-1)).toBe("106.00%, the stakes' sum")
    expect(bar.lines.at(-1)).toBe(
      "Its reports' stakes sum to 106.00%, past its listed shares, as their periods overlap: the bar is drawn to that sum."
    )
    drawn(bar).forEach((width, i) =>
      expect(width).toBeCloseTo(percents(bar.segments)[i]!, 6)
    )
  })

  test("names BBCA's largest holder, Robert Budi Hartono behind it by the register report's month and publish day, and the close", async () => {
    const { lines, aside } = await controlBar(viewOf("bbca"))
    expect(lines).toEqual([
      "Largest holder PT DWIMURIA INVESTAMA ANDALAN 54.94%, worth Rp379,287.72 B. Held for Robert Budi Hartono, its ultimate beneficial owner by Nov 2026's register report, published 9 Dec 2026.",
      "Values at the close of 17 Dec 2026, Rp5,600.",
    ])
    expect(aside).toBe("≥1% holders 58.18% · Under 1% 41.82%")
  })

  test("gives each of GOTO's three above-5% holders a segment of its own", async () => {
    const { segments, aside } = await controlBar(viewOf("goto"))
    expect(segments).toEqual([
      "SVF GT SUBCO (SINGAPORE) PTE. LTD. 7.65%",
      "TAOBAO CHINA HOLDING LIMITED 7.43%",
      "PT GOTO GOJEK TOKOPEDIA TBK 7.13%",
      "Rest of the 1% to 5% band, 16 holders 29.71%",
      "Under 1% 48.08%",
    ])
    expect(aside).toBe("≥1% holders 51.92% · Under 1% 48.08%")
  })

  test("says when GOTO's report names no ultimate beneficial owner behind its largest holder", async () => {
    const { lines } = await controlBar(viewOf("goto"))
    expect(lines).toEqual([
      "Largest holder SVF GT SUBCO (SINGAPORE) PTE. LTD. 7.65%, worth Rp2,095.35 B. Nov 2026's register report, published 9 Dec 2026, names no ultimate beneficial owner through it.",
      "Values at the close of 17 Dec 2026, Rp23.",
    ])
  })

  test("says when BBRI's report names its largest holder its own ultimate beneficial owner", async () => {
    // BBRI's read, its Nov 2026 register report naming Danantara itself,
    // directly, beside Hery Gunardi.
    const read = readOf("bbri")
    const { lines } = await controlBar(
      Effect.runSync(
        investorHarborView({
          ...read,
          owners: [
            ...read.owners,
            {
              code: read.owners[0]!.code,
              holder: HolderKey.make("ASSET DANANTARA MANAGEMENT"),
              name: "Danantara Asset Management",
              direct: true,
              route: undefined,
              percentage: "53,08",
              thousandths: 53_080,
              through: undefined,
              of: undefined,
            },
          ],
        })
      )
    )
    expect(lines).toEqual([
      "Largest holder DANANTARA ASSET MANAGEMENT 53.08%, worth Rp230,070.56 B. Nov 2026's register report, published 10 Dec 2026, names it its own ultimate beneficial owner.",
      "Values at the close of 17 Dec 2026, Rp2,860.",
    ])
  })

  test("says when BBCA's report names its largest holder its own owner too, beside Robert Budi Hartono", async () => {
    const read = readOf("bbca")
    const { lines } = await controlBar(
      Effect.runSync(
        investorHarborView({
          ...read,
          owners: [
            ...read.owners,
            {
              code: read.owners[0]!.code,
              holder: HolderKey.make("ANDALAN DWIMURIA INVESTAMA"),
              name: "PT Dwimuria Investama Andalan",
              direct: true,
              route: undefined,
              percentage: "54,94",
              thousandths: 54_940,
              through: undefined,
              of: undefined,
            },
          ],
        })
      )
    )
    expect(lines[0]).toBe(
      "Largest holder PT DWIMURIA INVESTAMA ANDALAN 54.94%, worth Rp379,287.72 B. Held for Robert Budi Hartono, its ultimate beneficial owner by Nov 2026's register report, published 9 Dec 2026. It names it its own too."
    )
  })

  test("draws a stock held whole by one holder as its one segment, padding none", async () => {
    // BBCA's read, PT Dwimuria holding all of it: Under 1% is then none.
    const read = readOf("bbca")
    const { segments, padded, aside } = await controlBar(
      Effect.runSync(
        investorHarborView({
          ...read,
          links: read.links
            .filter(({ name }) => name === "PT DWIMURIA INVESTAMA ANDALAN")
            .map((link) => ({ ...link, percentageHundredths: 10_000 })),
        })
      )
    )
    expect(segments).toEqual(["PT DWIMURIA INVESTAMA ANDALAN 100.00%"])
    expect(padded).toEqual([])
    expect(aside).toBe("≥1% holders 100.00% · Under 1% 0.00%")
  })

  test("says when there's no register report, nor a close", async () => {
    const goto = viewOf("goto")
    if (goto.focus?.kind !== "stock") throw new Error("GOTO is a stock")
    const { lines } = await controlBar({
      ...goto,
      focus: {
        ...goto.focus,
        owners: undefined,
        stocks: { ...goto.focus.stocks, closes: new Map() },
        bands: goto.focus.bands.map((band) => ({
          ...band,
          holders: band.holders.map((holder) => ({
            ...holder,
            value: undefined,
          })),
        })),
      },
    })
    expect(lines).toEqual([
      "Largest holder SVF GT SUBCO (SINGAPORE) PTE. LTD. 7.65%. No register report by 17 Dec 2026 names its ultimate beneficial owner.",
      "No close on 17 Dec 2026, so no values.",
    ])
  })
})
