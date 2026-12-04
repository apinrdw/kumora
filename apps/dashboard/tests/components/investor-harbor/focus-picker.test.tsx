// @vitest-environment happy-dom
// The Investor Harbor search's matches, opened and typed into.
import { StockCode } from "@workspace/relay"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, test } from "vitest"

import { FocusPicker } from "@/components/investor-harbor/focus-picker"
import { HolderKey } from "@/domain/holdings"
import type { FocusMatch } from "@/lib/investor-harbor-search"

const RUDY = HolderKey.make("RUDY")

const list = {
  stocks: [],
  holders: [
    { key: RUDY, name: "RUDY" },
    {
      key: HolderKey.make("KWONG LOW TUCK"),
      name: "LOW TUCK KWONG",
      reportedAs: "Dato' Low Tuck Kwong",
    },
  ],
  owners: [
    { key: HolderKey.make("MEITY SUBIANTO"), name: "Meity Subianto" },
    { key: RUDY, name: "Rudy", of: StockCode.make("AADI") },
    { key: RUDY, name: "Rudy", of: StockCode.make("TRUE") },
  ],
}

let root: Root
let host: HTMLElement
const picked: Array<FocusMatch> = []
beforeEach(() => {
  picked.length = 0
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  act(() =>
    root.render(
      <FocusPicker
        state={{ _tag: "Ready", list }}
        onPick={(match) => picked.push(match)}
      />
    )
  )
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const type = (query: string) =>
  act(async () => {
    const input = host.querySelector("input")
    if (input === null) throw new Error("no search")
    input.focus()
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )?.set?.call(input, query)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })

const options = () => [
  ...document.querySelectorAll<HTMLElement>('[role="option"]'),
]
const texts = () =>
  options().map((each) => [...each.children].map((part) => part.textContent))

test("says what each match is", async () => {
  await type("y s")
  expect(texts()).toEqual([["Meity Subianto", "Ultimate beneficial owner"]])
  await type("low")
  expect(texts()).toEqual([
    ["LOW TUCK KWONG", "Holder · ultimate beneficial owner"],
  ])
  await type("rudy")
  expect(texts()).toEqual([
    ["RUDY", "Holder"],
    ["Rudy", "Ultimate beneficial owner of AADI"],
    ["Rudy", "Ultimate beneficial owner of TRUE"],
  ])
})

test("picks the one clicked of three of one key", async () => {
  await type("rudy")
  await act(async () => options()[2]?.click())
  expect(picked).toEqual([
    { kind: "owner", key: RUDY, name: "Rudy", of: "TRUE" },
  ])
})
