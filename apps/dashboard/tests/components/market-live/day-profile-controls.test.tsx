// @vitest-environment happy-dom
import { Effect } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, test } from "vitest"

import { DayProfileControls } from "@/components/market-live/day-profile-controls"
import type { DayProfilesRead } from "@/components/market-live/day-profiles-header"
import { makeListenerStore } from "@/components/market-live/listener-store"
import {
  onSettings,
  profileSettings,
} from "@/components/market-live/use-chart-settings"
import { shownColumns } from "@/lib/day-profiles"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

// The canvas, on a plot of `plot` px: it tells the columns it shows, and again
// on each change of the settings.
const canvasOf = (plot: number) => {
  const store = Effect.runSync(makeListenerStore<DayProfilesRead>(undefined))
  const tell = () =>
    store.set({
      columns: Effect.runSync(
        shownColumns(Effect.runSync(profileSettings).columns, plot)
      ),
      figures: undefined,
      pointed: undefined,
    })
  return { store, tell, stop: onSettings(tell) }
}

let root: ReturnType<typeof createRoot>
let stop = () => {}
const open = async (plot: number) => {
  const canvas = canvasOf(plot)
  stop = canvas.stop
  await act(async () =>
    root.render(<DayProfileControls store={canvas.store} />)
  )
  return canvas
}
beforeEach(() => {
  localStorage.clear()
  root = createRoot(document.body.appendChild(document.createElement("div")))
})
afterEach(() => {
  act(() => root.unmount())
  stop()
  document.body.innerHTML = ""
})

const toggles = () => [
  ...document.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"),
]
const pressed = () =>
  toggles()
    .filter((toggle) => toggle.getAttribute("aria-pressed") === "true")
    .map((toggle) => toggle.textContent)
const blocks = () => [
  ...document.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
]
const click = (button: HTMLElement | undefined) =>
  act(async () => button!.click())

test("the toggles wait for the canvas, then show the columns it does", async () => {
  const { tell } = await open(512)
  expect(toggles().map((toggle) => toggle.textContent)).toEqual([
    "Volume",
    "Delta",
    "TPO",
  ])
  expect(toggles().every((toggle) => toggle.disabled)).toBe(true)
  await act(async () => tell())
  expect(toggles().some((toggle) => toggle.disabled)).toBe(false)
  expect(pressed()).toEqual(["Volume", "Delta", "TPO"])
})

test("a toggle chooses its own column, and leaves the others to the width", async () => {
  const { tell } = await open(288)
  await act(async () => tell())
  expect(pressed()).toEqual([])
  await click(toggles()[1])
  expect(pressed()).toEqual(["Delta"])
  expect(Effect.runSync(profileSettings).columns).toEqual({ delta: true })
  await click(toggles()[1])
  expect(pressed()).toEqual([])
  expect(Effect.runSync(profileSettings).columns).toEqual({ delta: false })
})

test("a toggle pressed twice before the canvas draws again is back where it was", async () => {
  const { tell } = await open(512)
  await act(async () => tell())
  // A held chart takes a toggle up as it is let go.
  stop()
  await click(toggles()[1])
  expect(pressed()).toEqual(["Volume", "TPO"])
  await click(toggles()[1])
  expect(pressed()).toEqual(["Volume", "Delta", "TPO"])
  expect(Effect.runSync(profileSettings).columns).toEqual({ delta: true })
  await click(toggles()[2])
  expect(blocks()).toEqual([])
})

test("the block length shows only while TPO is on, and picks 5, 15 or 30 minutes", async () => {
  const { tell } = await open(288)
  await act(async () => tell())
  expect(blocks()).toEqual([])
  await click(toggles()[2])
  const group = document.querySelector('[role="radiogroup"]')!
  expect(group.getAttribute("aria-label")).toBe("TPO block length")
  expect(blocks().map((block) => block.textContent)).toEqual([
    "5m",
    "15m",
    "30m",
  ])
  const picked = () =>
    blocks().find((block) => block.getAttribute("aria-checked") === "true")
      ?.textContent
  expect(picked()).toBe("30m")
  await click(blocks()[0])
  expect(picked()).toBe("5m")
  expect(Effect.runSync(profileSettings).block).toBe(5)
  await click(toggles()[2])
  expect(blocks()).toEqual([])
})
