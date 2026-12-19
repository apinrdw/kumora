// @vitest-environment happy-dom
// A page's loader asked again when its answer may change: each load arms the
// next read, a load that names the same delay as the one before included.
import type * as Router from "@tanstack/react-router"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, test, vi } from "vitest"

import { useLoaderRefresh } from "@/components/market-live/selected-code-day"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

// One router for every render, as the app's is.
const mocks = vi.hoisted(() => {
  const invalidate = vi.fn<() => Promise<void>>()
  return { invalidate, router: { invalidate } }
})

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof Router>()),
  useRouter: () => mocks.router,
}))

afterEach(() => {
  vi.useRealTimers()
  mocks.invalidate.mockReset()
  document.body.innerHTML = ""
})

function Page({ loaded }: { loaded: { readonly refreshIn: number } }) {
  useLoaderRefresh(loaded.refreshIn, loaded)
  return null
}

test("a load naming the same delay as the last arms the next read", () => {
  vi.useFakeTimers()
  const root = createRoot(
    document.body.appendChild(document.createElement("div"))
  )
  act(() => root.render(<Page loaded={{ refreshIn: 300_000 }} />))
  act(() => void vi.advanceTimersByTime(301_000))
  expect(mocks.invalidate).toHaveBeenCalledTimes(1)
  // The read's answer: a new load, building still, five minutes again.
  act(() => root.render(<Page loaded={{ refreshIn: 300_000 }} />))
  act(() => void vi.advanceTimersByTime(301_000))
  expect(mocks.invalidate).toHaveBeenCalledTimes(2)
  act(() => root.unmount())
})
