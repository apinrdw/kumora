// The Holder map's frame times (apinrdw/kumora#777): a production build of the
// real graph on a synthetic hub (apps/dashboard/bench/holder-map), at 200,
// 1,000 and 3,000 nodes, with the CPU as it is and 4x slower. It asserts no
// bar: it prints each action's mean, median and p95 ms a frame (a median hides
// a page that stalls, then catches up in quick frames), and the mean ms of
// main thread a frame, with the machine's load. Run it on a quiet machine:
//
//   vp run bench:holder-map
//
// `-g "3000 nodes"` runs some, `HOLDER_MAP_BENCH_NODES=300,500` other sizes.
// To time another commit by the same method, check it out elsewhere,
// `vp install`, copy this commit's apps/dashboard/bench there, and name that
// page:
//
//   HOLDER_MAP_BENCH_PAGE=<checkout>/apps/dashboard/bench/holder-map vp run bench:holder-map
//
// A build from before the map eased (it has no `[data-node]`) is timed at what
// it has: pan, zoom and hover.
import { expect, test, type CDPSession, type Page } from "@playwright/test"
import { loadavg } from "node:os"

import {
  EASE,
  EMPHASIS_EASE,
  MOST_EASED,
} from "../../dashboard/src/components/holder-map/frame-loop.ts"

// A stamp's shape, and the page's `window.holderMapBench`, are
// apps/dashboard/bench/holder-map/main.tsx's.
interface Stamp {
  readonly at: number
  readonly busy: boolean
}
declare global {
  interface Window {
    holderMapBench?: {
      refocus: () => void
      toggleOffList: () => void
      start: () => void
      stop: () => ReadonlyArray<Stamp>
    }
    // Read by what apps/dashboard/bench/holder-map/vite.config.ts writes.
    __mostEased?: number
  }
}

const SIZES = (process.env.HOLDER_MAP_BENCH_NODES ?? "200,1000,3000")
  .split(",")
  .map(Number)
const SLOWDOWNS = [1, 4]
// A drag's and a wheel's length, and a mouse's report rate, in ms.
const GESTURE = 3_000
const REPORT = 8
// The map's frame, by its height: holder-map-graph.tsx's `HEIGHT`, which names
// this, as that module can't be loaded here.
const FRAME = '[style*="height: 480px"]'
const REPEATS = 10
// What is let settle between two.
const REST = 700

interface Run {
  // Each frame's ms.
  readonly frames: ReadonlyArray<number>
  // Of each ease, the frames it was shown in, and the longest, the one that
  // rendered a new picture included.
  readonly eases: ReadonlyArray<{ frames: number; longest: number }>
  // The main thread's mean ms a frame.
  readonly work?: number
}

const quantile = (values: ReadonlyArray<number>, q: number) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
}
const shown = (value: number | undefined) =>
  value === undefined ? undefined : Math.round(value * 10) / 10

const summary = ({ frames, eases, work }: Run) => ({
  frames: frames.length,
  mean: shown(frames.reduce((sum, ms) => sum + ms, 0) / frames.length),
  p50: shown(quantile(frames, 0.5)),
  p95: shown(quantile(frames, 0.95)),
  max: shown(Math.max(...frames)),
  ...(work === undefined ? {} : { work: shown(work) }),
  ...(eases.length === 0
    ? {}
    : {
        perEase: quantile(
          eases.map(({ frames: count }) => count),
          0.5
        ),
        longest: shown(
          quantile(
            eases.map(({ longest }) => longest),
            0.5
          )
        ),
      }),
})

const start = (page: Page) =>
  page.evaluate(() => window.holderMapBench?.start())
const stop = (page: Page) =>
  page.evaluate(() => window.holderMapBench?.stop() ?? [])

const gaps = (stamps: ReadonlyArray<Stamp>) =>
  stamps.slice(1).map(({ at }, index) => at - stamps[index]!.at)

const taskSeconds = async (cdp: CDPSession) => {
  const { metrics } = await cdp.send("Performance.getMetrics")
  return metrics.find(({ name }) => name === "TaskDuration")?.value ?? 0
}

// Sends `act` each `every` ms for a gesture, as a mouse reports, whether or
// not the page has kept up, and times the frames.
async function gesture(
  page: Page,
  cdp: CDPSession,
  every: number,
  act: (done: number) => Promise<unknown>
): Promise<Run> {
  const before = await taskSeconds(cdp)
  await start(page)
  const began = performance.now()
  const sent: Array<Promise<unknown>> = []
  for (;;) {
    const done = (performance.now() - began) / GESTURE
    if (done >= 1) break
    sent.push(act(done))
    await new Promise((next) => setTimeout(next, every))
  }
  const stamps = await stop(page)
  const work = (await taskSeconds(cdp)) - before
  await Promise.all(sent)
  const frames = gaps(stamps)
  return {
    frames,
    eases: [],
    work: (work * 1000) / frames.length,
  }
}

// Times `act` and the `ms` it eases over, again and again: from the first
// frame with the new picture up, which styles and paints it, to the ease's
// end. What is laid out first, `busy`, is left out.
async function eased(
  page: Page,
  ms: number,
  act: (at: number) => Promise<unknown>
): Promise<Run> {
  const frames: Array<number> = []
  const eases: Array<{ frames: number; longest: number }> = []
  for (let at = 0; at < REPEATS; at++) {
    await page.waitForTimeout(REST)
    await start(page)
    await page.waitForTimeout(100)
    const acted = await page.evaluate(() => performance.now())
    await act(at)
    await expect(page.locator("svg[aria-busy]")).toHaveCount(0, {
      timeout: 120_000,
    })
    await page.waitForTimeout(ms * 2)
    const stamps = await stop(page)
    const lastBusy = stamps.map(({ busy }) => busy).lastIndexOf(true)
    const first =
      lastBusy >= 0
        ? lastBusy + 1
        : stamps.findIndex(({ at: stamp }) => stamp > acted)
    const began = stamps[first]!.at
    const all = gaps(stamps)
    const own = all.filter((_gap, each) => {
      const from = stamps[each]!.at
      return each >= first && from <= began + ms
    })
    frames.push(...own)
    eases.push({
      frames: own.length,
      longest: Math.max(all[first - 1] ?? 0, ...own),
    })
  }
  return { frames, eases }
}

async function open(page: Page, nodes: number, slowdown: number) {
  await page.goto(`/?nodes=${nodes}`)
  await expect(page.getByText("Laying out the map…")).toHaveCount(0, {
    timeout: 120_000,
  })
  const frame = page.locator(FRAME).first()
  await expect(frame.locator("svg").first()).toBeVisible()
  await page.waitForTimeout(REST)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Performance.enable")
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: slowdown })
  const box = (await frame.boundingBox())!
  const point = (x: number, y: number) => ({
    x: box.x + box.width * x,
    y: box.y + box.height * y,
  })
  return { cdp, point }
}

type Point = { readonly x: number; readonly y: number }

async function pan(page: Page, cdp: CDPSession, centre: Point) {
  const move = (point: Point, type = "mouseMoved", clickCount = 0) =>
    cdp.send("Input.dispatchMouseEvent", {
      type: type as "mouseMoved",
      ...point,
      button: "left",
      buttons: type === "mouseReleased" ? 0 : 1,
      clickCount,
    })
  await move(centre, "mousePressed", 1)
  const at = (done: number) => ({
    x: centre.x + Math.sin(done * 4 * Math.PI) * 120,
    y: centre.y + Math.sin(done * 6 * Math.PI) * 60,
  })
  const run = await gesture(page, cdp, REPORT, (done) => move(at(done)))
  await move(centre, "mouseReleased", 1)
  await page.mouse.move(1, 1)
  return run
}

// In to three times and out again, by the wheel.
const zoom = (page: Page, cdp: CDPSession, centre: Point) =>
  gesture(page, cdp, REPORT * 2, (done) =>
    cdp.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      ...centre,
      deltaX: 0,
      deltaY: done < 0.5 ? -8 : 8,
    })
  )

// From one node to another.
const hover = (page: Page, point: (x: number, y: number) => Point) =>
  eased(page, EMPHASIS_EASE, (at) => {
    const { x, y } = point(at % 2 === 0 ? 0.35 : 0.65, 0.5)
    return page.mouse.move(x, y)
  })

const report = async (label: string, run: Run) => {
  const load = loadavg()[0]!.toFixed(1)
  const line = `${label}: ${JSON.stringify({ ...summary(run), load })}`
  test.info().annotations.push({ type: "holder map", description: line })
  console.log(line)
}

for (const slowdown of SLOWDOWNS)
  for (const nodes of SIZES) {
    test(`pan of ${nodes} nodes at ${slowdown}x`, async ({ page }) => {
      const { cdp, point } = await open(page, nodes, slowdown)
      await report(
        `${nodes} nodes, ${slowdown}x, pan`,
        await pan(page, cdp, point(0.5, 0.5))
      )
    })

    test(`${nodes} nodes at ${slowdown}x`, async ({ page }) => {
      const { cdp, point } = await open(page, nodes, slowdown)
      const label = (what: string) => `${nodes} nodes, ${slowdown}x, ${what}`
      const eases = (await page.locator("[data-node]").count()) > 0

      await report(label("zoom"), await zoom(page, cdp, point(0.5, 0.5)))
      await page.waitForTimeout(REST)
      await page.getByRole("button", { name: "Fit to view" }).click()
      await report(label("hover"), await hover(page, point))
      // On to the map and off it, which lowers or lets up every node.
      await page.mouse.move(1, 1)
      await report(
        label("hover in and out"),
        await eased(page, EMPHASIS_EASE, (at) => {
          const { x, y } = at % 2 === 0 ? point(0.5, 0.5) : { x: 1, y: 1 }
          return page.mouse.move(x, y)
        })
      )
      if (!eases) return
      await page.mouse.move(1, 1)
      const changes = async (how: string) => {
        await report(
          label(`Off list toggle, ${how}`),
          await eased(page, EASE, () =>
            page.evaluate(() => window.holderMapBench?.toggleOffList())
          )
        )
        await report(
          label(`refocus, ${how}`),
          await eased(page, EASE, () =>
            page.evaluate(() => window.holderMapBench?.refocus())
          )
        )
      }
      await changes("as it is")
      // The least of the limits it eases at.
      if (nodes <= MOST_EASED.glide) return
      // What the map would do without its limits.
      await page.addInitScript(() => {
        window.__mostEased = Infinity
      })
      const lifted = await open(page, nodes, slowdown)
      await report(label("hover, eased"), await hover(page, lifted.point))
      await page.mouse.move(1, 1)
      await changes("eased")
    })
  }
