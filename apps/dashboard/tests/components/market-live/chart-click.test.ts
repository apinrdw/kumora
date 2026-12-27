// @vitest-environment happy-dom
import { Effect } from "effect"
import type { IChartApi, MouseEventParams, Time } from "lightweight-charts"
import { afterEach, beforeEach, expect, it } from "vitest"

import { subscribeClicks } from "@/components/market-live/chart-click"

// A chart that, as Lightweight Charts does, hears a finger lift on the page's
// root and takes it for a tap, a pinch's too.
const at = {} as MouseEventParams<Time>
const heard = new Set<(at: MouseEventParams<Time>) => void>()
const chart = {
  subscribeClick: (each: (at: MouseEventParams<Time>) => void) =>
    heard.add(each),
  unsubscribeClick: (each: (at: MouseEventParams<Time>) => void) =>
    heard.delete(each),
} as unknown as IChartApi
const click = () => heard.forEach((each) => each(at))

let element: HTMLElement
let elsewhere: HTMLElement
let clicks = 0
let stop = () => {}
beforeEach(() => {
  element = document.body.appendChild(document.createElement("div"))
  elsewhere = document.body.appendChild(document.createElement("div"))
  document.documentElement.addEventListener("touchend", click)
  clicks = 0
  stop = Effect.runSync(
    subscribeClicks({ chart, element, clicked: () => (clicks += 1) })
  )
})
afterEach(() => {
  stop()
  document.documentElement.removeEventListener("touchend", click)
  document.body.innerHTML = ""
})
// A finger lands on or leaves `target`, and `touches` are on the page then.
const touch = (
  type: "touchstart" | "touchend",
  target: HTMLElement,
  touches: ReadonlyArray<HTMLElement>
) =>
  target.dispatchEvent(
    Object.assign(new Event(type, { bubbles: true }), {
      touches: touches.map((each) => ({ target: each })),
    })
  )

it("tells a tap, but not the end of a pinch, whichever finger lifts first", () => {
  touch("touchstart", element, [element])
  touch("touchend", element, [])
  expect(clicks).toBe(1)
  touch("touchstart", element, [element])
  touch("touchstart", element, [element, element])
  touch("touchend", element, [element])
  touch("touchend", element, [])
  expect(clicks).toBe(1)
})

it("tells a mouse's click and a tap after a pinch", () => {
  touch("touchstart", element, [element, element])
  touch("touchend", element, [])
  click()
  expect(clicks).toBe(1)
  touch("touchstart", element, [element])
  touch("touchend", element, [])
  expect(clicks).toBe(2)
})

it("tells a tap while another finger rests elsewhere on the page", () => {
  touch("touchstart", elsewhere, [elsewhere])
  touch("touchstart", element, [elsewhere, element])
  touch("touchend", element, [elsewhere])
  expect(clicks).toBe(1)
})
