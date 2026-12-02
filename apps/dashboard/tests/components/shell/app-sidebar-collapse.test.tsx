// @vitest-environment happy-dom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, test } from "vitest"

import { mountAt } from "../../support/render-at"
import { AppSidebar } from "@/components/shell/app-sidebar"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const viewer = {
  name: "Ayu Lestari",
  email: "ayu@example.com",
  features: ["market-live", "account"],
  impersonating: false,
} as const

afterEach(() => window.localStorage.clear())

const mount = async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  await mountAt(root, "/", () => <AppSidebar viewer={viewer} />)
  const toggle = () =>
    host.querySelector<HTMLButtonElement>(
      'button[aria-label="Collapse navigation"]'
    )!
  return {
    toggle,
    nav: () => host.querySelector("nav")!,
    click: () => act(() => toggle().click()),
    unmount: () => {
      act(() => root.unmount())
      host.remove()
    },
  }
}

test("the sidebar starts expanded, with its Collapse toggle unpressed", async () => {
  const sidebar = await mount()
  expect(sidebar.toggle().getAttribute("aria-pressed")).toBe("false")
  expect(sidebar.nav().hasAttribute("data-collapsed")).toBe(false)
  sidebar.unmount()
})

test("collapsing is remembered after a reload, and expanding undoes it", async () => {
  const first = await mount()
  first.click()
  expect(first.toggle().getAttribute("aria-pressed")).toBe("true")
  expect(first.nav().hasAttribute("data-collapsed")).toBe(true)
  first.unmount()

  const reloaded = await mount()
  expect(reloaded.nav().hasAttribute("data-collapsed")).toBe(true)
  reloaded.click()
  expect(reloaded.nav().hasAttribute("data-collapsed")).toBe(false)
  reloaded.unmount()

  const again = await mount()
  expect(again.toggle().getAttribute("aria-pressed")).toBe("false")
  again.unmount()
})
