// @vitest-environment happy-dom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, test } from "vitest"

import { StockCodePicker } from "@/components/market-live/stock-code-picker"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

test("with no code list for the day, the picker says the relay sends it from the XC tab", () => {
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
    "No code list for this day yet. The relay sends it from the XC tab."
  )
  expect(container.innerHTML).not.toMatch(/Stockbit|Ajaib/)
  act(() => root.unmount())
})
