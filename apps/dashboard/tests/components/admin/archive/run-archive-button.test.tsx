// @vitest-environment happy-dom
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router"
import { act, type ComponentProps, useState } from "react"
import { createRoot } from "react-dom/client"
import { describe, expect, onTestFinished, test, vi } from "vitest"

import { RunArchiveButton } from "@/components/admin/archive/run-archive-button"
import type { RunId } from "@/server/archive/run"

import {
  endedSession,
  sentTo,
  SIGN_IN,
} from "../../../support/ended-session.ts"
import { mountAt } from "../../../support/render-at.tsx"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const IMPORTING =
  "This archive's runs are still being copied into ArchiveDb. Try again to continue."

describe("while a run that starts disables it", () => {
  const show = async (
    props: Partial<ComponentProps<typeof RunArchiveButton>>
  ) => {
    let setInProgress = (_: boolean) => {}
    const start = vi.fn<() => Promise<{ readonly id: RunId }>>()
    const Page = () => {
      const [inProgress, set] = useState(false)
      setInProgress = set
      return (
        <RunArchiveButton inProgress={inProgress} start={start} {...props}>
          Run now
        </RunArchiveButton>
      )
    }
    const container = document.body.appendChild(document.createElement("div"))
    const root = createRoot(container)
    await mountAt(root, "/", () => <Page />)
    onTestFinished(async () => {
      await act(async () => root.unmount())
      container.remove()
    })
    const button = container.querySelector("button")
    button?.focus()
    const run = (inProgress: boolean) =>
      act(async () => setInProgress(inProgress))
    return { button, start, run }
  }

  test("keeps the focus when asked to", async () => {
    const { button, start, run } = await show({ keepsFocus: true })
    await run(true)
    expect(button?.getAttribute("aria-disabled")).toBe("true")
    expect(button?.disabled).toBe(false)
    expect(document.activeElement).toBe(button)
    await act(async () => button?.click())
    expect(start).not.toHaveBeenCalled()
    await run(false)
    expect(button?.getAttribute("aria-disabled")).not.toBe("true")
    expect(document.activeElement).toBe(button)
  })

  test("is a disabled button otherwise", async () => {
    const { button, run } = await show({})
    await run(true)
    expect(button?.disabled).toBe(true)
    expect(button?.className).not.toContain("data-disabled:")
  })
})

test("a start after the session ended signs in again", async () => {
  const assign = sentTo()
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  await mountAt(root, "/", () => (
    <RunArchiveButton inProgress={false} start={endedSession}>
      Run now
    </RunArchiveButton>
  ))
  onTestFinished(async () => {
    await act(async () => root.unmount())
    container.remove()
  })
  await act(async () => container.querySelector("button")?.click())
  await vi.waitFor(() =>
    expect(assign).toHaveBeenCalledWith(expect.stringMatching(SIGN_IN))
  )
})

test("a refused start says the server's refusal", async () => {
  // A Conflict, as a server function's caller receives it.
  const start = () =>
    Promise.reject(
      Response.json({ error: "Conflict", message: IMPORTING }, { status: 409 })
    )
  const rootRoute = createRootRoute({
    component: () => (
      <>
        <RunArchiveButton inProgress={false} start={start}>
          Run now
        </RunArchiveButton>
        <Outlet />
      </>
    ),
  })
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  await router.load()
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  await act(async () => {
    root.render(<RouterProvider router={router} />)
  })
  await act(async () => {
    container.querySelector("button")?.click()
  })
  await vi.waitFor(() =>
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      IMPORTING
    )
  )
  await act(async () => {
    root.unmount()
  })
})
