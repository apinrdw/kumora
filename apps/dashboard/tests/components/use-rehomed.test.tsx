// @vitest-environment happy-dom
import { act, Activity, useEffect, useState, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, expect, test } from "vitest"

import { useHome, useRehomed } from "@/components/use-rehomed"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

type Place = "tab" | "cell" | "under"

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

// The counter's three places; `place` is the window's, none while it can't
// be known.
function Page({ place }: { place: Place | undefined }) {
  const counter = useRehomed(<Counter />, { place, serverPlace: "cell" })
  return (
    <>
      <section aria-label="tab">{counter.at("tab")}</section>
      <section aria-label="cell">{counter.at("cell")}</section>
      <section aria-label="under">{counter.at("under")}</section>
      {counter.portal}
    </>
  )
}

const region = (name: string) =>
  document.querySelector(`section[aria-label="${name}"]`)!

const mount = (page: (place: Place | undefined) => ReactNode) => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  return {
    show: (place: Place | undefined) => act(() => root.render(page(place))),
    unmount: () => act(() => root.unmount()),
  }
}

afterEach(() => {
  document.body.innerHTML = ""
})

test("a re-homed pane moves to its place and keeps its state", () => {
  mounts = 0
  const page = mount((place) => <Page place={place} />)
  page.show("tab")
  expect(region("tab").textContent).toBe("0")
  expect(region("cell").textContent).toBe("")

  act(() => region("tab").querySelector("button")!.click())
  page.show("cell")
  expect(region("tab").textContent).toBe("")
  expect(region("cell").textContent).toBe("1")

  page.show("under")
  expect(region("cell").textContent).toBe("")
  expect(region("under").textContent).toBe("1")

  page.show("tab")
  expect(region("tab").textContent).toBe("1")
  expect(mounts).toBe(1)
  page.unmount()
})

test("the server renders the pane in its server place", () => {
  expect(renderToString(<Page place={undefined} />)).toMatch(
    /<section aria-label="tab"><div class="contents"><\/div><\/section><section aria-label="cell"><div class="contents"><button[^>]*>0<\/button><\/div><\/section>/
  )
})

// A slot: an empty place another component portals into.
function SlotPage({ place }: { place: Place | undefined }) {
  const slot = useHome({ place })
  return (
    <>
      <section aria-label="tab">{slot.at("tab")}</section>
      <section aria-label="cell">{slot.at("cell")}</section>
      <div>{slot.into(<Counter />)}</div>
    </>
  )
}

test("a home takes what another part of the page portals into it", () => {
  mounts = 0
  const page = mount((place) => <SlotPage place={place} />)
  page.show(undefined)
  expect(region("cell").textContent).toBe("")
  page.show("tab")
  expect(region("tab").textContent).toBe("0")
  page.show("cell")
  expect(region("cell").textContent).toBe("0")
  expect(mounts).toBe(1)
  page.unmount()
})

// A place in a pane that rests behind another tab.
function RestingPage({ resting }: { resting: boolean }) {
  const slot = useHome({ place: "cell" })
  return (
    <Activity mode={resting ? "hidden" : "visible"}>
      <section aria-label="cell">{slot.at("cell")}</section>
      {slot.into(<Counter />)}
    </Activity>
  )
}

// Put in again, a scroller in it would start from its top.
test("a home stays in its place while the pane around it rests", () => {
  mounts = 0
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  act(() => root.render(<RestingPage resting={false} />))
  const node = region("cell").querySelector("button")!.parentElement!
  const moves: Array<MutationRecord> = []
  const watch = new MutationObserver((records) => moves.push(...records))
  watch.observe(node.parentElement!, { childList: true })
  act(() => root.render(<RestingPage resting />))
  act(() => root.render(<RestingPage resting={false} />))
  moves.push(...watch.takeRecords())
  expect(moves.length).toBe(0)
  expect(region("cell").textContent).toBe("0")
  act(() => root.unmount())
})
