// @vitest-environment happy-dom
// The map's controls: in a row, and on a phone in the Filters drawer (spec
// apinrdw/kumora#780, "Controls"). Its drag and its place are e2e's.
import { act, useState } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { Filters } from "@/components/market-bubbles/filters"
import {
  PHONE_VIEW,
  type MarketBubblesSearch,
} from "@/lib/market-bubbles-search"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
// What happy-dom lacks of a popup's browser APIs.
HTMLElement.prototype.showPopover = function () {}
HTMLElement.prototype.hidePopover = function () {}
Element.prototype.getAnimations = () => []
Element.prototype.scrollIntoView = function () {}
Element.prototype.checkVisibility = () => true

const onChange = vi.fn<(patch: MarketBubblesSearch) => void>()
let root: ReturnType<typeof createRoot>

// The map's link of the code "BBCA", its one bubble.
function Page() {
  const [find, setFind] = useState("")
  return (
    <>
      <Filters
        view={PHONE_VIEW}
        onChange={onChange}
        frame={{ _tag: "Empty" }}
        find={find}
        onFind={setFind}
        findMatch={() =>
          find !== "" && "BBCA".includes(find)
            ? document.querySelector<HTMLElement>("svg a")!
            : undefined
        }
        onSnapshot={() => {}}
      />
      <svg>
        <a href="/market-ocean?code=BBCA">BBCA</a>
      </svg>
    </>
  )
}

beforeEach(async () => {
  root = createRoot(document.body.appendChild(document.createElement("div")))
  await act(async () => root.render(<Page />))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ""
  onChange.mockReset()
})

const button = (scope: ParentNode, name: string) =>
  [...scope.querySelectorAll<HTMLElement>("button")].find(
    (each) => (each.getAttribute("aria-label") ?? each.textContent) === name
  )!
const trigger = () => button(document, "Filters")
const drawer = () => document.querySelector('[role="dialog"]')
const open = async () => {
  trigger().focus()
  await act(async () => trigger().click())
  return drawer()!
}
const closed = () => vi.waitFor(() => expect(drawer()).toBeNull())
const press = (key: string) =>
  act(async () => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
    )
  })

test("Filters opens a drawer named Filters, with every control", async () => {
  expect(drawer()).toBeNull()
  const sheet = await open()
  expect(
    document.getElementById(sheet.getAttribute("aria-labelledby")!)?.textContent
  ).toBe("Filters")
  expect(
    [...sheet.querySelectorAll<HTMLButtonElement>('[role="combobox"]')].map(
      (each) => each.labels[0]?.textContent
    )
  ).toEqual(["Size", "Colour", "Sector"])
  expect(
    [...sheet.querySelectorAll('[role="radiogroup"]')].map((each) =>
      each.getAttribute("aria-label")
    )
  ).toEqual(["Window", "Codes shown"])
  expect(sheet.querySelector('input[type="search"]')).not.toBeNull()
  expect(button(sheet, "Snapshot")).toBeDefined()
})

test("a choice in the drawer changes the view and leaves it open", async () => {
  const sheet = await open()
  const item = (name: string) =>
    [...sheet.querySelectorAll<HTMLElement>('button[role="radio"]')].find(
      (each) => each.textContent === name
    )!
  expect(item("Top 50").getAttribute("aria-checked")).toBe("true")
  await act(async () => item("Top 100").click())
  await act(async () => item("30s").click())
  expect(onChange.mock.calls).toEqual([[{ top: 100 }], [{ window: "30s" }]])
  expect(drawer()).toBe(sheet)
})

test.each(["Close", "Escape"])(
  "%s closes the drawer and gives the focus back to Filters",
  async (by) => {
    const sheet = await open()
    if (by === "Escape") await press("Escape")
    else await act(async () => button(sheet, "Close").click())
    await closed()
    expect(document.activeElement).toBe(trigger())
  }
)

const bubble = () => document.querySelector("svg a")!
// The row's field, or the drawer's.
const field = (scope: ParentNode) =>
  scope.querySelector<HTMLInputElement>('input[type="search"]')!
const type = async (scope: ParentNode, text: string) => {
  await act(async () => field(scope).focus())
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(field(scope), text)
    field(scope).dispatchEvent(new Event("input", { bubbles: true }))
  })
}

test("Enter in the row's field focuses the match; typing doesn't", async () => {
  await type(document, "BBC")
  expect(document.activeElement).toBe(field(document))
  await press("Enter")
  expect(document.activeElement).toBe(bubble())
  expect(field(document).value).toBe("BBC")
})

test.each(["", "ZZZZ"])(
  "Enter on %j, which nothing matches, does nothing",
  async (text) => {
    await type(document, text)
    await press("Enter")
    expect(document.activeElement).toBe(field(document))
    const sheet = await open()
    await type(sheet, text)
    await press("Enter")
    expect(drawer()).toBe(sheet)
    expect(document.activeElement).toBe(field(sheet))
  }
)

test("Enter in the drawer's field closes it and focuses the match", async () => {
  const sheet = await open()
  await type(sheet, "BBCA")
  await press("Enter")
  await closed()
  expect(document.activeElement).toBe(bubble())
  // It gives the focus back to Filters the next time it is closed.
  await open()
  await act(async () => button(drawer()!, "Close").click())
  await closed()
  expect(document.activeElement).toBe(trigger())
})

test("Escape clears the row's field", async () => {
  await type(document, "BBCA")
  await press("Escape")
  expect(field(document).value).toBe("")
  expect(document.activeElement).toBe(field(document))
})

test("Escape clears the drawer's field, then closes the drawer", async () => {
  const sheet = await open()
  await type(sheet, "BBCA")
  await press("Escape")
  expect(field(sheet).value).toBe("")
  expect(drawer()).toBe(sheet)
  await press("Escape")
  await closed()
  expect(document.activeElement).toBe(trigger())
})
