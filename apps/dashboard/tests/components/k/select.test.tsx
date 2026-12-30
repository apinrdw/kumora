// @vitest-environment happy-dom
import { act } from "react"
import type { ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { KSelect } from "@/components/k/select"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
// What happy-dom lacks of a popup's browser APIs.
HTMLElement.prototype.showPopover = function () {}
HTMLElement.prototype.hidePopover = function () {}
Element.prototype.getAnimations = () => []
Element.prototype.scrollIntoView = function () {}
Element.prototype.checkVisibility = () => true

const OPTIONS = [
  { value: "value", label: "Value" },
  { value: "volume", label: "Volume" },
  { value: "freq", label: "Frequency" },
] as const

let root: ReturnType<typeof createRoot>
beforeEach(() => {
  root = createRoot(document.body.appendChild(document.createElement("div")))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ""
})

const render = (select: ReactNode) => act(async () => root.render(select))
const trigger = () =>
  document.querySelector<HTMLButtonElement>('button[role="combobox"]')!
const options = () => [
  ...document.querySelectorAll<HTMLElement>('[role="option"]'),
]
const option = (label: string) =>
  options().find((each) => each.textContent === label)!
const open = () => act(async () => trigger().click())

test("a combobox named by its label shows the picked option, on the server too", async () => {
  const select = <KSelect label="Size" options={OPTIONS} value="volume" />
  expect(renderToStaticMarkup(select)).toMatch(
    /<button[^>]*>.*Volume.*<\/button>/
  )
  await render(select)
  expect(trigger().textContent).toBe("Volume")
  expect(
    [...trigger().labels].map((label) => label.textContent),
    "a label's click reaches it"
  ).toEqual(["Size"])
})

test("its open list names itself, marks the picked option and reports another's value", async () => {
  const onValueChange = vi.fn<(value: string) => void>()
  await render(
    <KSelect
      label="Size"
      options={OPTIONS}
      value="volume"
      onValueChange={onValueChange}
    />
  )
  await open()
  expect(options().map((each) => each.textContent)).toEqual([
    "Value",
    "Volume",
    "Frequency",
  ])
  expect(options().map((each) => each.getAttribute("aria-selected"))).toEqual([
    "false",
    "true",
    "false",
  ])
  const list = document.querySelector('[role="listbox"]')!
  expect(
    list
      .getAttribute("aria-labelledby")
      ?.split(" ")
      .map((id) => document.getElementById(id)?.textContent)
      .join(" ") ?? list.getAttribute("aria-label")
  ).toContain("Size")
  await act(async () => option("Frequency").click())
  expect(onValueChange.mock.calls).toEqual([["freq"]])
  expect(trigger().textContent, "the value is the caller's").toBe("Volume")
})

test("an uncontrolled one starts on its default, or its placeholder", async () => {
  await render(<KSelect label="Size" options={OPTIONS} defaultValue="value" />)
  expect(trigger().textContent).toBe("Value")
  await open()
  await act(async () => option("Volume").click())
  expect(trigger().textContent).toBe("Volume")
  await render(<KSelect key="empty" label="Size" options={OPTIONS} />)
  expect(trigger().textContent).toBe("Select…")
})

test("its hint describes it, its error marks it invalid, and disabled disables it", async () => {
  await render(
    <KSelect label="Size" options={OPTIONS} value="value" hint="How big" />
  )
  const described = () =>
    document.getElementById(trigger().getAttribute("aria-describedby")!)
      ?.textContent
  expect(described()).toBe("How big")
  expect(trigger().getAttribute("aria-invalid")).not.toBe("true")
  await render(
    <KSelect
      label="Size"
      options={OPTIONS}
      value="value"
      error="Pick one"
      disabled
    />
  )
  expect(described()).toBe("Pick one")
  expect(trigger().getAttribute("aria-invalid")).toBe("true")
  expect(trigger().disabled).toBe(true)
})
