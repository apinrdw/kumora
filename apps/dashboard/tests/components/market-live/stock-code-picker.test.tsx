// @vitest-environment happy-dom
import { act } from "react"
import { createRoot, hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { expect, test, vi } from "vitest"

import { StockCode } from "@workspace/relay"

import { StockCodePicker } from "@/components/market-live/stock-code-picker"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

test("with no code list for the day, the picker says the relay sends it from the A tab", () => {
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  act(() =>
    root.render(
      <StockCodePicker
        list={{ _tag: "Missing" }}
        label="Add code…"
        open="always"
        onPick={() => {}}
      />
    )
  )
  expect(container.textContent).toContain(
    "No code list for this day yet. The relay sends it from the A tab."
  )
  expect(container.innerHTML).not.toMatch(/Stockbit|Ajaib/)
  act(() => root.unmount())
})

// React hears no focus event from before it hydrates the page.
test("a picker focused and typed in before the page hydrates opens on what was typed", async () => {
  const onFocus = vi.fn<() => void>()
  const picker = (
    <StockCodePicker
      list={{
        _tag: "Ready",
        codes: [
          { code: StockCode.make("BBCA"), name: "", kind: "share" },
          { code: StockCode.make("WBSA"), name: "", kind: "share" },
        ],
      }}
      label="Stock"
      onPick={() => {}}
      onFocus={onFocus}
    />
  )
  const container = document.body.appendChild(document.createElement("div"))
  container.innerHTML = renderToString(picker)
  const input = container.querySelector("input")
  input?.focus()
  Reflect.set(HTMLInputElement.prototype, "value", "WB", input)

  const root = await act(() => hydrateRoot(container, picker))
  expect(onFocus).toHaveBeenCalled()
  expect(input?.value).toBe("WB")
  expect(
    [...container.querySelectorAll('[role="option"]')].map(
      ({ textContent }) => textContent
    )
  ).toEqual(["WBSA"])
  await act<void>(() => root.unmount())
  container.remove()
})

test("a picker without focus stays closed when the page hydrates", async () => {
  const onFocus = vi.fn<() => void>()
  const picker = (
    <StockCodePicker
      list={{ _tag: "Loading" }}
      label="Stock"
      onPick={() => {}}
      onFocus={onFocus}
    />
  )
  const container = document.body.appendChild(document.createElement("div"))
  container.innerHTML = renderToString(picker)
  const root = await act(() => hydrateRoot(container, picker))
  expect(onFocus).not.toHaveBeenCalled()
  expect(container.querySelector('[role="listbox"]')).toBeNull()
  await act<void>(() => root.unmount())
  container.remove()
})
