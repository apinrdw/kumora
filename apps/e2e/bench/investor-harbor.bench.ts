// Investor Harbor's frame times (apinrdw/kumora#777, apinrdw/kumora#798): a
// production build of the real graph on a synthetic hub
// (apps/dashboard/bench/investor-harbor), at 200, 300, 1,000 and 3,000 nodes, with
// the CPU as it is and 4x slower. It asserts no bar: it prints each action's
// mean, median and p95 ms a frame (a median hides a page that stalls, then
// catches up in quick frames), and the mean ms of main thread a frame, with the
// machine's load. Each test waits for a quiet machine first:
//
//   vp run bench:investor-harbor
//
// `-g "3000 nodes"` runs some, `INVESTOR_HARBOR_BENCH_NODES=300,500` other sizes,
// `INVESTOR_HARBOR_BENCH_HEIGHT=740` in a frame as tall as the page's (a 5K
// screen's map: `INVESTOR_HARBOR_BENCH_WIDTH=2635 INVESTOR_HARBOR_BENCH_HEIGHT=2034
// INVESTOR_HARBOR_BENCH_DPR=2`), and
// `INVESTOR_HARBOR_BENCH_FOCUS=holder` a holder's hub, whose hop beyond has names: at
// 300 nodes all are shown, at 301 none of theirs. To time another commit by the
// same method, check it out elsewhere, `vp install`, and name its own page:
//
//   INVESTOR_HARBOR_BENCH_PAGE=<checkout>/apps/dashboard/bench/investor-harbor vp run bench:investor-harbor
//
// A build is timed at what it has: from before the map eased (no
// `[data-node]`), pan, zoom and hover; from before the band rings, no drag,
// filter or opening.
import { expect, test, type CDPSession, type Page } from "@playwright/test"
import { loadavg } from "node:os"

import {
  EASE,
  EMPHASIS_EASE,
  MOST_EASED,
} from "../../dashboard/src/components/investor-harbor/frame-loop.ts"

// A stamp's shape, and the page's `window.investorHarborBench`, are
// apps/dashboard/bench/investor-harbor/main.tsx's.
interface Stamp {
  readonly at: number
  readonly busy: boolean
}
declare global {
  interface Window {
    investorHarborBench?: {
      refocus: () => void
      toggleOffList: () => void
      toggle?: (filter: "1%") => void
      close?: () => void
      open?: () => void
      start: () => void
      stop: () => ReadonlyArray<Stamp>
    }
    // Read by what apps/dashboard/bench/investor-harbor/vite.config.ts writes.
    __mostEased?: number
  }
}

const SIZES = (process.env.INVESTOR_HARBOR_BENCH_NODES ?? "200,300,1000,3000")
  .split(",")
  .map(Number)
const SLOWDOWNS = [1, 4]
const HEIGHT = process.env.INVESTOR_HARBOR_BENCH_HEIGHT ?? "480"
const FOCUS = process.env.INVESTOR_HARBOR_BENCH_FOCUS ?? "stock"
// The load a test starts under, and how long it is waited for, in ms.
const QUIET = 2
const PATIENCE = 600_000
// A drag's and a wheel's length, and a mouse's report rate, in ms.
const GESTURE = 3_000
const REPORT = 8
// The map's frame: its primitive's root, by the name that
// apps/dashboard/src/components/investor-harbor/map-canvas.ts gives it, or, in a build from before it, by its
// height.
const FRAME = '[data-slot="investor-harbor-canvas"], [style*="height: 480px"]'
// What apps/dashboard/bench/investor-harbor/hub.ts has in a hub's ids: of its focus,
// and of the node the large fan hangs on.
const FOCUS_ID = ":FOC"
const FAN_ID = FOCUS === "stock" ? "holder:HOLDER 0" : "stock:AAAA"
const REPEATS = 10
// What is let settle between two.
const REST = 700
const LAID_OUT = { timeout: 120_000 }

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
  page.evaluate(() => window.investorHarborBench?.start())
const stop = (page: Page) =>
  page.evaluate(() => window.investorHarborBench?.stop() ?? [])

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
  act: (at: number) => Promise<unknown>,
  before: () => Promise<unknown> = () => Promise.resolve()
): Promise<Run> {
  const frames: Array<number> = []
  const eases: Array<{ frames: number; longest: number }> = []
  for (let at = 0; at < REPEATS; at++) {
    await before()
    await page.waitForTimeout(REST)
    await start(page)
    await page.waitForTimeout(100)
    const acted = await page.evaluate(() => performance.now())
    await act(at)
    await expect(page.locator("svg[aria-busy]")).toHaveCount(0, LAID_OUT)
    await expect(page.getByText("Laying out the map…")).toHaveCount(0, LAID_OUT)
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

type Point = { readonly x: number; readonly y: number }

// A dot as drawn, in px of the page: how far it reaches from its centre.
interface Dot extends Point {
  readonly id: string
  readonly reach: number
}

const dotsOf = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<SVGElement>("[data-node]")].map(
      (node): Dot => {
        const shape = node.querySelector("circle, polygon") ?? node
        const { x, y, width, height } = shape.getBoundingClientRect()
        return {
          id: node.dataset.node ?? "",
          x: x + width / 2,
          y: y + height / 2,
          reach: Math.max(width, height) / 2,
        }
      }
    )
  )

const away = (one: Point, other: Point) =>
  Math.hypot(one.x - other.x, one.y - other.y)

async function open(page: Page, nodes: number, slowdown: number) {
  await page.goto(`/?nodes=${nodes}&height=${HEIGHT}&focus=${FOCUS}`)
  await expect(page.getByText("Laying out the map…")).toHaveCount(0, LAID_OUT)
  const frame = page.locator(FRAME).first()
  await expect(frame.locator("svg").first()).toBeVisible()
  await page.waitForTimeout(REST)
  const box = (await frame.boundingBox())!
  const point = (x: number, y: number) => ({
    x: box.x + box.width * x,
    y: box.y + box.height * y,
  })
  const dots = await dotsOf(page)
  // The dot but the focus's that is nearest a point.
  const dotBy = (at: Point) =>
    dots
      .filter(({ id }) => !id.includes(FOCUS_ID))
      .sort((a, b) => away(a, at) - away(b, at))
      .at(0) ?? at
  // The point of the map nearest its centre that is on no dot and under nothing,
  // where a press drags the map.
  const clear: Array<Point> = []
  for (let x = box.x + 8; x < box.x + box.width; x += 8)
    for (let y = box.y + 8; y < box.y + box.height; y += 8)
      if (dots.every((dot) => away(dot, { x, y }) > dot.reach + 4))
        clear.push({ x, y })
  const centre = point(0.5, 0.5)
  clear.sort((a, b) => away(a, centre) - away(b, centre))
  const empty = await page.evaluate(
    ({ points, map }) =>
      points.find(({ x, y }) =>
        document.elementFromPoint(x, y)?.closest(map)
      ) ?? points[0],
    { points: clear, map: FRAME }
  )
  if (empty === undefined) throw new Error("dots cover all of the map")
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Performance.enable")
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: slowdown })
  return { cdp, point, dots, dotBy, empty }
}

// Presses at `from` and drags round it. What it drags is as `moves` says, when
// the map's nodes have places to be read.
async function drag(
  page: Page,
  cdp: CDPSession,
  from: Point,
  moves: "map" | "node"
) {
  const move = (point: Point, type = "mouseMoved", clickCount = 0) =>
    cdp.send("Input.dispatchMouseEvent", {
      type: type as "mouseMoved",
      ...point,
      button: "left",
      buttons: type === "mouseReleased" ? 0 : 1,
      clickCount,
    })
  const before = await dotsOf(page)
  await move(from)
  await move(from, "mousePressed", 1)
  const at = (done: number) => ({
    x: from.x + Math.sin(done * 4 * Math.PI) * 120,
    y: from.y + Math.sin(done * 6 * Math.PI) * 60,
  })
  const run = await gesture(page, cdp, REPORT, (done) => move(at(done)))
  await move({ x: from.x + 40, y: from.y + 30 })
  await page.waitForTimeout(REST)
  const after = new Map((await dotsOf(page)).map((dot) => [dot.id, dot]))
  if (after.size > 0) {
    const moved = before.filter((dot) => away(dot, after.get(dot.id)!) > 20)
    if (moves === "map") expect(moved.length).toBe(before.length)
    else {
      expect(moved.length).toBeGreaterThan(0)
      expect(moved.length).toBeLessThan(before.length)
    }
  }
  await move(from, "mouseReleased", 1)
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

// From one to the other, in turn.
const hover = (page: Page, one: Point, other: Point) =>
  eased(page, EMPHASIS_EASE, (at) => {
    const { x, y } = at % 2 === 0 ? one : other
    return page.mouse.move(x, y)
  })

const report = async (label: string, run: Run) => {
  const load = loadavg()[0]!.toFixed(1)
  const line = `${label}: ${JSON.stringify({ ...summary(run), load })}`
  test.info().annotations.push({ type: "investor harbor", description: line })
  console.log(line)
}

type Opened = Awaited<ReturnType<typeof open>>

// A drag of the node the large fan hangs on, if its build drags nodes.
async function fanDrag(page: Page, { cdp, dots }: Opened, label: string) {
  const node = dots.find(({ id }) => id === FAN_ID)
  if (node !== undefined)
    await report(label, await drag(page, cdp, node, "node"))
  await page.getByRole("button", { name: "Fit to view" }).click()
}

// What a build eases: all of it at `how` of its limits.
async function changes(
  page: Page,
  { dotBy, point }: Opened,
  label: (what: string) => string,
  how: "as it is" | "eased"
) {
  const [near, far] = [dotBy(point(0.35, 0.5)), dotBy(point(0.65, 0.5))]
  await report(label(`hover, ${how}`), await hover(page, near, far))
  // On to the map and off it, which lowers or lets up every node.
  const off = { x: 1, y: 1 }
  await page.mouse.move(off.x, off.y)
  await report(
    label(`hover in and out, ${how}`),
    await hover(page, dotBy(point(0.5, 0.5)), off)
  )
  if ((await page.locator("[data-node]").count()) === 0) return
  await page.mouse.move(off.x, off.y)
  await report(
    label(`Off list toggle, ${how}`),
    await eased(page, EASE, () =>
      page.evaluate(() => window.investorHarborBench?.toggleOffList())
    )
  )
  await report(
    label(`refocus, ${how}`),
    await eased(page, EASE, () =>
      page.evaluate(() => window.investorHarborBench?.refocus())
    )
  )
  if (!(await ringed(page))) return
  await report(
    label(`filter, ${how}`),
    await eased(page, EASE, () =>
      page.evaluate(() => window.investorHarborBench?.toggle?.("1%"))
    )
  )
  await report(
    label(`opening, ${how}`),
    await eased(
      page,
      EASE,
      () => page.evaluate(() => window.investorHarborBench?.open?.()),
      () => page.evaluate(() => window.investorHarborBench?.close?.())
    )
  )
}

// Whether the build has the band rings' drag, filters and opening.
const ringed = (page: Page) =>
  page.evaluate(() => window.investorHarborBench?.toggle !== undefined)

const lift = (page: Page) =>
  page.addInitScript(() => {
    window.__mostEased = Infinity
  })

test.beforeEach(async () => {
  test.setTimeout(PATIENCE + 1_200_000)
  const until = performance.now() + PATIENCE
  while (loadavg()[0]! >= QUIET && performance.now() < until)
    await new Promise((next) => setTimeout(next, 5_000))
})

for (const slowdown of SLOWDOWNS) {
  for (const nodes of SIZES) {
    const label = (what: string) => `${nodes} nodes, ${slowdown}x, ${what}`

    test(`pan of ${nodes} nodes at ${slowdown}x`, async ({ page }) => {
      const { cdp, empty } = await open(page, nodes, slowdown)
      await report(label("pan"), await drag(page, cdp, empty, "map"))
    })

    test(`zoom of ${nodes} nodes at ${slowdown}x`, async ({ page }) => {
      const { cdp, point } = await open(page, nodes, slowdown)
      await report(label("zoom"), await zoom(page, cdp, point(0.5, 0.5)))
    })

    test(`drag of ${nodes} nodes at ${slowdown}x`, async ({ page }) => {
      const opened = await open(page, nodes, slowdown)
      test.skip(!(await ringed(page)), "drags no node")
      await fanDrag(page, opened, label("drag, as it is"))
      if (nodes <= MOST_EASED.glide) return
      await lift(page)
      await fanDrag(
        page,
        await open(page, nodes, slowdown),
        label("drag, eased")
      )
    })

    test(`eases of ${nodes} nodes at ${slowdown}x`, async ({ page }) => {
      await changes(page, await open(page, nodes, slowdown), label, "as it is")
    })

    // What the map would do without its limits.
    test(`lifted, ${nodes} nodes at ${slowdown}x`, async ({ page }) => {
      test.skip(nodes <= MOST_EASED.glide, "none of them is over a limit")
      await lift(page)
      await changes(page, await open(page, nodes, slowdown), label, "eased")
    })
  }
}
