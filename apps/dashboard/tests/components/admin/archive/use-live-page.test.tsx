// @vitest-environment happy-dom
import { redirect } from "@tanstack/react-router"
import { loadServerFn } from "@workspace/server/loader"
import { act, useEffect, useRef, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import {
  type NextRun,
  useLivePage,
} from "@/components/admin/archive/use-live-page"
import { nextDisclosureRun } from "@/server/disclosures/schedule"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

interface Page {
  readonly now: string
  readonly running: boolean
  // Whether a run of it has ended, and its record doesn't say so yet.
  readonly unrecorded?: boolean
  readonly items: ReadonlyArray<string>
}

// The page as read `second` seconds into the minute.
const at = (
  second: number,
  running: boolean,
  items: ReadonlyArray<string> = []
): Page => ({
  now: `2026-12-01T15:00:${String(second).padStart(2, "0")}.000Z`,
  running,
  items,
})

// The same, of a run whose end the record doesn't say yet.
const endedAt = (second: number): Page => ({
  ...at(second, false),
  unrecorded: true,
})

const read = vi.fn<() => Promise<Page>>()
const load = loadServerFn(read)

let root: Root
let container: HTMLElement
let visibility: DocumentVisibilityState
beforeEach(() => {
  vi.useFakeTimers()
  visibility = "visible"
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility
  )
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.restoreAllMocks()
  read.mockReset()
  vi.useRealTimers()
})

// What the route's loader reads next, as after a run starts.
let reload = (_: Page) => {}

function Harness({ first, nextRun }: { first: Page; nextRun?: NextRun }) {
  const [loaded, setLoaded] = useState(first)
  useEffect(() => {
    reload = setLoaded
  }, [])
  const heading = useRef<HTMLHeadingElement>(null)
  const page = useLivePage(loaded, {
    inProgress: ({ running }) => running,
    unrecorded: ({ unrecorded }) => unrecorded === true,
    nextRun: () => nextRun,
    load,
    landing: heading,
  })
  return (
    <>
      <h1 ref={heading} tabIndex={-1}>
        {page.now.slice(17, 19)}
      </h1>
      {page.items.map((item) => (
        <button key={item} type="button">
          {item}
        </button>
      ))}
    </>
  )
}

const show = (first: Page, nextRun?: NextRun) =>
  act(async () => root.render(<Harness first={first} nextRun={nextRun} />))
// Just past the 5 seconds, as a refresh takes some of the time itself.
const INTERVAL = 5_100
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
// Each interval alone: React renders only as an act ends.
const passEach = async (intervals: number) => {
  for (let i = 0; i < intervals; i++) await pass(INTERVAL)
}
const shown = () => container.querySelector("h1")?.textContent
const turn = (state: DocumentVisibilityState) =>
  act(async () => {
    visibility = state
    document.dispatchEvent(new Event("visibilitychange"))
    await vi.advanceTimersByTimeAsync(0)
  })

describe("the live page", () => {
  test("refreshes every 5 seconds while a run is in progress, and no more once none is", async () => {
    read.mockResolvedValueOnce(at(5, true))
    await show(at(0, true))
    await pass(4_900)
    expect(read).not.toHaveBeenCalled()
    await pass(200)
    expect(shown()).toBe("05")
    read.mockResolvedValueOnce(at(10, false))
    await pass(INTERVAL)
    expect(shown()).toBe("10")
    await pass(60_000)
    expect(read).toHaveBeenCalledTimes(2)
  })

  test("goes on past a run that ended as the page was read, until its end is recorded", async () => {
    await show(at(0, true))
    read.mockResolvedValueOnce(endedAt(5))
    await pass(INTERVAL)
    read.mockResolvedValueOnce(at(10, false))
    await pass(INTERVAL)
    expect(shown()).toBe("10")
    await pass(60_000)
    expect(read).toHaveBeenCalledTimes(2)
  })

  test("gives up on a run whose end is never recorded, until another starts", async () => {
    let second = 0
    read.mockImplementation(() => Promise.resolve(endedAt((second += 1))))
    await show(endedAt(0))
    await passEach(10)
    expect(read).toHaveBeenCalledTimes(3)
    await act(async () => reload(at(40, true)))
    second = 40
    await passEach(10)
    expect(read).toHaveBeenCalledTimes(7)
  })

  test("a refresh that fails isn't one the end was awaited by", async () => {
    await show(endedAt(0))
    read.mockRejectedValue(new TypeError("Failed to fetch"))
    await pass(4 * INTERVAL)
    read.mockResolvedValue(at(30, false))
    await pass(INTERVAL)
    expect(shown()).toBe("30")
  })

  test("asks for nothing while no run is in progress, shown again or not", async () => {
    await show(at(0, false))
    await turn("hidden")
    await turn("visible")
    await pass(60_000)
    expect(read).not.toHaveBeenCalled()
  })

  test("begins when a run starts from the page", async () => {
    await show(at(0, false))
    await act(async () => reload(at(2, true)))
    read.mockResolvedValue(at(7, true))
    await pass(INTERVAL)
    expect(shown()).toBe("07")
  })

  test("waits while the tab is hidden, and refreshes at once when it shows", async () => {
    read.mockResolvedValue(at(40, true))
    await show(at(0, true))
    await turn("hidden")
    await pass(60_000)
    expect(read).not.toHaveBeenCalled()
    await turn("visible")
    expect(read).toHaveBeenCalledOnce()
    expect(shown()).toBe("40")
    await pass(INTERVAL)
    expect(read).toHaveBeenCalledTimes(2)
  })

  test("waits for a tab hidden from the start", async () => {
    visibility = "hidden"
    read.mockResolvedValue(at(40, true))
    await show(at(0, true))
    await pass(60_000)
    expect(read).not.toHaveBeenCalled()
    await turn("visible")
    expect(shown()).toBe("40")
  })

  test("waits for a slow refresh before the next", async () => {
    let answer = (_: Page) => {}
    read.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve
      })
    )
    await show(at(0, true))
    await pass(20_000)
    expect(read).toHaveBeenCalledOnce()
    await act(async () => answer(at(20, true)))
    expect(shown()).toBe("20")
  })

  test("keeps the last data when a refresh fails, and tries again", async () => {
    await show(at(0, true))
    read.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    read.mockRejectedValueOnce(
      Response.json({ error: "Conflict", message: "Copying." }, { status: 409 })
    )
    await pass(2 * INTERVAL)
    expect(read).toHaveBeenCalledTimes(2)
    expect(shown()).toBe("00")
    read.mockResolvedValueOnce(at(15, true))
    await pass(INTERVAL)
    expect(shown()).toBe("15")
  })

  test("sends an ended session to sign in and back", async () => {
    const assign = vi
      .spyOn(window.location, "assign")
      .mockImplementation(() => {})
    await show(at(0, true))
    read.mockRejectedValue(redirect({ href: "/sign-in" }))
    await pass(INTERVAL)
    expect(assign).toHaveBeenCalledWith(
      expect.stringMatching(/^\/sign-in\?redirect=/)
    )
  })

  test("a refresh read before the loader's data doesn't replace it", async () => {
    let answer = (_: Page) => {}
    read.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve
      })
    )
    await show(at(0, true))
    await pass(INTERVAL)
    await act(async () => reload(at(6, true)))
    await act(async () => answer(at(5, false)))
    expect(shown()).toBe("06")
  })

  test("gives the focus to the heading when a reload takes its element away", async () => {
    await show(at(0, false, ["kept", "gone"]))
    const [kept, gone] = container.querySelectorAll("button")
    kept?.focus()
    await act(async () => reload(at(1, false, ["kept", "gone"])))
    expect(document.activeElement).toBe(kept)
    gone?.focus()
    await act(async () => reload(at(2, true, ["kept"])))
    expect(document.activeElement).toBe(container.querySelector("h1"))
    // A focus the admin took away stays away.
    container.querySelector("h1")?.blur()
    await act(async () => reload(at(3, true, [])))
    expect(document.activeElement).toBe(document.body)
  })

  test("keeps the focus, and gives it to the heading when its element goes", async () => {
    read.mockResolvedValueOnce(at(5, true, ["kept", "gone"]))
    await show(at(0, true, ["kept", "gone"]))
    const button = (name: string) =>
      [...container.querySelectorAll("button")].find(
        ({ textContent }) => textContent === name
      )
    button("gone")?.focus()
    await pass(INTERVAL)
    expect(document.activeElement).toBe(button("gone"))
    read.mockResolvedValueOnce(at(10, true, ["kept"]))
    await pass(INTERVAL)
    expect(document.activeElement).toBe(container.querySelector("h1"))
    read.mockResolvedValueOnce(at(15, true, []))
    await pass(INTERVAL)
    expect(document.activeElement).toBe(container.querySelector("h1"))
  })
})

describe("the live page of an archive whose schedule runs each quarter hour", () => {
  // 14 minutes before the 15:15 run.
  beforeEach(() => vi.setSystemTime("2026-12-01T15:01:00.000Z"))
  const MINUTE = 60_000
  const showScheduled = (first: Page) => show(first, nextDisclosureRun)

  test("refreshes once shortly after each, and not before", async () => {
    read.mockResolvedValue(at(20, false))
    await showScheduled(at(0, false))
    await pass(14 * MINUTE + 20_000)
    expect(read).not.toHaveBeenCalled()
    await pass(40_000)
    expect(read).toHaveBeenCalledOnce()
    expect(shown()).toBe("20")
    await pass(14 * MINUTE)
    expect(read).toHaveBeenCalledOnce()
    await pass(MINUTE)
    expect(read).toHaveBeenCalledTimes(2)
  })

  test("follows the run it finds to its end, then waits for the next", async () => {
    read.mockResolvedValueOnce(at(20, true))
    await showScheduled(at(0, false))
    await pass(15 * MINUTE)
    expect(shown()).toBe("20")
    const found = read.mock.calls.length
    read.mockResolvedValueOnce(at(25, false))
    await pass(INTERVAL)
    expect(shown()).toBe("25")
    await pass(10 * MINUTE)
    expect(read).toHaveBeenCalledTimes(found + 1)
    read.mockResolvedValueOnce(at(30, false))
    await pass(6 * MINUTE)
    expect(shown()).toBe("30")
  })

  test("waits while the tab is hidden, and refreshes at once when it shows if one was missed", async () => {
    read.mockResolvedValue(at(40, false))
    await showScheduled(at(0, false))
    await turn("hidden")
    await pass(50 * MINUTE)
    expect(read).not.toHaveBeenCalled()
    await turn("visible")
    expect(read).toHaveBeenCalledOnce()
    // 15:51: the next is due after 16:00, and none between.
    await pass(9 * MINUTE)
    expect(read).toHaveBeenCalledOnce()
    await pass(MINUTE)
    expect(read).toHaveBeenCalledTimes(2)
  })

  test("asks for nothing when it shows again with none missed", async () => {
    read.mockResolvedValue(at(40, false))
    await showScheduled(at(0, false))
    await turn("hidden")
    await pass(5 * MINUTE)
    await turn("visible")
    expect(read).not.toHaveBeenCalled()
    await pass(8 * MINUTE)
    expect(read).not.toHaveBeenCalled()
    await pass(2 * MINUTE)
    expect(read).toHaveBeenCalledOnce()
  })

  test("keeps the last data when one fails, and tries again soon", async () => {
    read.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    read.mockResolvedValue(at(40, false))
    await showScheduled(at(0, false))
    await pass(14 * MINUTE + 31_000)
    expect(read).toHaveBeenCalledOnce()
    expect(shown()).toBe("00")
    await pass(INTERVAL)
    expect(shown()).toBe("40")
    await pass(10 * MINUTE)
    expect(read).toHaveBeenCalledTimes(2)
  })
  test("gives up on a run whose end is never recorded, and still refreshes after the next run's time", async () => {
    read.mockImplementation(() => Promise.resolve(endedAt(20)))
    await showScheduled(endedAt(0))
    await passEach(10)
    expect(read).toHaveBeenCalledTimes(3)
    await pass(13 * MINUTE)
    expect(read).toHaveBeenCalledTimes(3)
    await pass(MINUTE)
    expect(read).toHaveBeenCalledTimes(4)
    await passEach(10)
    expect(read).toHaveBeenCalledTimes(4)
  })

  test("tries a failed refresh again past the reads that awaited an end", async () => {
    read.mockResolvedValue(endedAt(20))
    await showScheduled(endedAt(0))
    await passEach(10)
    expect(read).toHaveBeenCalledTimes(3)
    read.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    read.mockResolvedValueOnce(at(40, false))
    await pass(14 * MINUTE)
    expect(read).toHaveBeenCalledTimes(4)
    expect(shown()).toBe("20")
    await pass(INTERVAL)
    expect(shown()).toBe("40")
    await passEach(10)
    expect(read).toHaveBeenCalledTimes(5)
  })
})
