// @vitest-environment happy-dom
import { act, useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, expect, test, vi } from "vitest"

import { useRehomed } from "@/components/use-rehomed"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const WIDE = "(width >= 160rem)"

// A window whose width the test sets: WIDE matches while `wide` is on.
let wide = true
const lists = new Set<EventTarget>()
vi.stubGlobal("matchMedia", (query: string) => {
  const list = Object.assign(new EventTarget(), {
    get matches() {
      return query === WIDE && wide
    },
  })
  lists.add(list)
  return list
})
const resize = (to: boolean) =>
  act(() => {
    wide = to
    for (const list of lists) list.dispatchEvent(new Event("change"))
  })

afterEach(() => {
  wide = true
  lists.clear()
  document.body.innerHTML = ""
})

let mounts = 0
// A pane with state of its own: how often it mounted, and a count it keeps.
function Counter() {
  const [count, setCount] = useState(0)
  useEffect(() => {
    mounts += 1
  }, [])
  return (
    <button type="button" onClick={() => setCount(count + 1)}>
      {count}
    </button>
  )
}

// The counter is the Readout tab's panel from 2560 px, and fixed in its
// cell narrower.
function Page() {
  const counter = useRehomed(<Counter />, { query: WIDE, serverMatches: false })
  return (
    <>
      <section aria-label="Tab">{counter.at(true)}</section>
      <section aria-label="Cell">{counter.at(false)}</section>
      {counter.portal}
    </>
  )
}

const region = (name: string) =>
  document.querySelector(`section[aria-label="${name}"]`)!

test("a re-homed pane moves to its width's place and keeps its state", () => {
  mounts = 0
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(<Page />))
  expect(region("Tab").textContent).toBe("0")
  expect(region("Cell").textContent).toBe("")

  act(() => region("Tab").querySelector("button")!.click())
  resize(false)
  expect(region("Tab").textContent).toBe("")
  expect(region("Cell").textContent).toBe("1")

  resize(true)
  expect(region("Tab").textContent).toBe("1")
  expect(mounts).toBe(1)
  act(() => root.unmount())
})

test("the server renders the pane in its server width's place", () => {
  expect(renderToString(<Page />)).toMatch(
    /<section aria-label="Tab"><div class="contents"><\/div><\/section><section aria-label="Cell"><div class="contents"><button[^>]*>0<\/button><\/div><\/section>/
  )
})
