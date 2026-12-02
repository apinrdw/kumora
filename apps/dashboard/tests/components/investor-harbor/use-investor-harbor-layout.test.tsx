// @vitest-environment happy-dom
import { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, test, vi } from "vitest"

import type { LayoutRequest } from "@/components/investor-harbor/layout.worker"
import { useInvestorHarborLayout } from "@/components/investor-harbor/use-investor-harbor-layout"
import { HolderKey } from "@/domain/holdings"
import { investorHarborView } from "@/lib/investor-harbor"
import type { Layout } from "@/lib/investor-harbor-layout"
import type {
  InvestorHarborLink,
  InvestorHarborRead,
} from "@/server/holdings/investor-harbor-schema"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

// A layout worker that lays out each request with every node it was asked
// for, at the origin. Like the real one, it lays out one request at a time,
// in the order asked, and a terminated one lays out nothing more. It
// answers on its own unless `answering` is off, when the test steps it.
const requests: Array<LayoutRequest> = []
const workers: Array<FakeWorker> = []
let answering = true
class FakeWorker extends EventTarget {
  private readonly queue: Array<LayoutRequest> = []
  private terminated = false
  constructor() {
    super()
    workers.push(this)
  }
  postMessage(request: LayoutRequest) {
    requests.push(request)
    this.queue.push(request)
    if (answering) setTimeout(() => this.work())
  }
  // Lays out its oldest request, if it has one.
  work() {
    const request = this.queue.shift()
    if (request === undefined || this.terminated) return
    const layout: Layout = {
      rings: [],
      orbits: [],
      positions: Object.fromEntries(
        request.graph.nodes.map(({ id }) => [id, { x: 0, y: 0 }])
      ),
    }
    this.dispatchEvent(new MessageEvent("message", { data: { layout } }))
  }
  terminate() {
    this.terminated = true
  }
}
vi.stubGlobal("Worker", FakeWorker)

afterEach(() => {
  requests.length = 0
  workers.length = 0
  answering = true
})

const link = (name: string): InvestorHarborLink => ({
  code: StockCode.make("TRUE"),
  band: "5%",
  holder: HolderKey.make(name),
  name,
  percentageHundredths: 900,
  shares: 900_000,
  origin: "local",
  investorType: "CP",
  move: undefined,
  gap: false,
  crossing: undefined,
})

// TRUE's map on 20 Nov with `names` as its holders.
const graphOf = (names: ReadonlyArray<string>) => {
  const view = Effect.runSync(
    investorHarborView({
      day: WibDate.make("2026-11-20"),
      month: WibDate.make("2026-10-30"),
      refused: undefined,
      days: [WibDate.make("2026-11-20")],
      focus: {
        kind: "stock",
        code: StockCode.make("TRUE"),
        issuerName: "TRUE",
      },
      links: names.map(link),
      hops: [],
      custodians: [],
      issuers: [],
      closes: [],
      offList: [],
      offListCut: false,
      registerReport: undefined,
      owners: [],
      reported: [],
      reportedCut: false,
      undrawnRows: [],
      unreadReport: undefined,
      mostHeld: [],
      dayHolderMoves: [],
    } satisfies InvestorHarborRead)
  )
  const graph = view.focus?.graph
  if (graph === undefined) throw new Error("no focus")
  return graph
}

type Graph = ReturnType<typeof graphOf>

test("lays out again a graph of the same focus and day with new nodes, not an equivalent one", async () => {
  const seen: Array<Layout | undefined> = []
  const Probe = ({ graph }: { graph: Graph }) => {
    seen.push(useInvestorHarborLayout(graph))
    return null
  }
  const root = createRoot(document.createElement("div"))
  const settle = () =>
    act(() => new Promise((settled) => setTimeout(settled, 20)))
  const placed = () => Object.keys(seen.at(-1)?.positions ?? {}).length
  act(() => root.render(<Probe graph={graphOf(["A"])} />))
  await settle()
  expect(placed()).toBe(2)
  // A revalidation of the same focus and day that gained a holder.
  act(() => root.render(<Probe graph={graphOf(["A", "B"])} />))
  await settle()
  expect(requests).toHaveLength(2)
  expect(placed()).toBe(3)
  // A reload of the same graph keeps its layout.
  act(() => root.render(<Probe graph={graphOf(["A", "B"])} />))
  await settle()
  expect(requests).toHaveLength(2)
  expect(placed()).toBe(3)
  act(() => root.unmount())
})

test("lays out a refocus as soon as one layout's time passes, not behind the graph it replaced", async () => {
  answering = false
  const seen: Array<Layout | undefined> = []
  const Probe = ({ graph }: { graph: Graph }) => {
    seen.push(useInvestorHarborLayout(graph))
    return null
  }
  const root = createRoot(document.createElement("div"))
  // A hub focus, still laying out when the reader refocuses.
  act(() => root.render(<Probe graph={graphOf(["A", "B", "C"])} />))
  act(() => root.render(<Probe graph={graphOf(["D"])} />))
  // One layout's time passes on every worker the page has started.
  act(() => {
    for (const worker of workers) worker.work()
  })
  expect(Object.keys(seen.at(-1)?.positions ?? {})).toEqual([
    "stock:TRUE",
    "holder:D",
  ])
  act(() => root.unmount())
})

test("keeps its layout when the graph it was of comes back before the next is laid out", async () => {
  const seen: Array<Layout | undefined> = []
  const Probe = ({ graph }: { graph: Graph }) => {
    seen.push(useInvestorHarborLayout(graph))
    return null
  }
  const root = createRoot(document.createElement("div"))
  const settle = () =>
    act(() => new Promise((settled) => setTimeout(settled, 20)))
  act(() => root.render(<Probe graph={graphOf(["A"])} />))
  await settle()
  const first = seen.at(-1)
  answering = false
  act(() => root.render(<Probe graph={graphOf(["B"])} />))
  expect(seen.at(-1)).toBeUndefined()
  answering = true
  act(() => root.render(<Probe graph={graphOf(["A"])} />))
  await settle()
  expect(seen.at(-1)).toBe(first)
  act(() => root.unmount())
})
