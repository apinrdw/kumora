// @vitest-environment happy-dom
import { IconChevronLeft } from "@tabler/icons-react"
import { act, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { KIconButton } from "@/components/k/button"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const onClick = vi.fn<() => void>()

let root: Root
beforeEach(() => {
  root = createRoot(document.body.appendChild(document.createElement("div")))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ""
  vi.restoreAllMocks()
  onClick.mockReset()
})

const draw = async (props: Partial<ComponentProps<typeof KIconButton>>) => {
  await act(async () =>
    root.render(
      <KIconButton
        icon={IconChevronLeft}
        label="Previous month"
        onClick={onClick}
        {...props}
      />
    )
  )
  return document.querySelector("button")!
}

// ui-sdk warns of a tooltip whose trigger the keyboard can't reach.
test("a disabled icon button stays in reach of the keyboard, for its tooltip, and ignores presses", async () => {
  const warned = vi.spyOn(console, "warn").mockReturnValue()
  const button = await draw({ disabled: true })
  expect(warned).not.toHaveBeenCalled()
  expect(button.matches(":disabled")).toBe(false)
  expect(button.getAttribute("aria-disabled")).toBe("true")
  act(() => button.click())
  expect(onClick).not.toHaveBeenCalled()

  await draw({ disabled: false })
  expect(button.hasAttribute("aria-disabled")).toBe(false)
  act(() => button.click())
  expect(onClick).toHaveBeenCalledOnce()
})

test("without a tooltip, a disabled icon button leaves the tab order", async () => {
  const button = await draw({ disabled: true, tooltip: false })
  expect(button.matches(":disabled")).toBe(true)
})
