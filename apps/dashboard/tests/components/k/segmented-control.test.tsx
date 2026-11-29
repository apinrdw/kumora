// @vitest-environment happy-dom
import { act, useState } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { KSegmentedControl } from "@/components/k/segmented-control"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const OPTIONS = [
  { value: 100, label: "Top 100" },
  { value: 50, label: "Top 50" },
  { value: "all", label: "All" },
] as const
type Top = (typeof OPTIONS)[number]["value"]

const onPick = vi.fn<(value: Top) => void>()

function Codes() {
  const [top, setTop] = useState<Top>(50)
  return (
    <KSegmentedControl
      label="Codes shown"
      options={OPTIONS}
      value={top}
      onPick={(next) => {
        onPick(next)
        setTop(next)
      }}
    />
  )
}

let root: ReturnType<typeof createRoot>
beforeEach(async () => {
  root = createRoot(document.body.appendChild(document.createElement("div")))
  await act(async () => root.render(<Codes />))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ""
  onPick.mockReset()
})

const group = () => document.querySelector('[role="radiogroup"]')!
const items = () => [
  ...group().querySelectorAll<HTMLElement>('button[role="radio"]'),
]
const checked = () =>
  items()
    .filter((item) => item.getAttribute("aria-checked") === "true")
    .map((item) => item.textContent)
const press = (key: string) =>
  act(async () => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
    )
  })

test("it is a named radio group with one tab stop, on the picked option", () => {
  expect(group().getAttribute("aria-label")).toBe("Codes shown")
  expect(items().map((item) => item.textContent)).toEqual([
    "Top 100",
    "Top 50",
    "All",
  ])
  expect(checked()).toEqual(["Top 50"])
  expect(
    items()
      .filter((item) => item.tabIndex === 0)
      .map((item) => item.textContent)
  ).toEqual(["Top 50"])
})

test("a click picks an option by its own value, numbers kept", async () => {
  await act(async () => items()[0]!.click())
  expect(onPick.mock.calls).toEqual([[100]])
  expect(checked()).toEqual(["Top 100"])
})

test("arrows move to the next option and pick it, wrapping at the ends", async () => {
  items()[1]!.focus()
  await press("ArrowRight")
  expect(document.activeElement?.textContent).toBe("All")
  expect(checked()).toEqual(["All"])
  await press("ArrowRight")
  expect(checked()).toEqual(["Top 100"])
  await press("ArrowLeft")
  expect(checked()).toEqual(["All"])
  expect(onPick.mock.calls).toEqual([["all"], [100], ["all"]])
})
