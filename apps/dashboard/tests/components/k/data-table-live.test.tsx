// @vitest-environment happy-dom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, expect, test } from "vitest"

import { KDataTable, type KColumn } from "@/components/k/data-table"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let root: Root | undefined

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  rendered = []
  document.body.innerHTML = ""
})

type Row = { code: string; last: number }

// Each code whose row rendered, once per render.
let rendered: Array<string> = []

const COLUMNS: ReadonlyArray<KColumn<Row>> = [
  { key: "code", label: "Code" },
  {
    key: "last",
    label: "Last",
    cell: (row) => {
      rendered.push(row.code)
      return row.last
    },
  },
]

// The table as a live page renders it each second: fresh row objects, and a
// fresh click handler.
const table = (
  rows: ReadonlyArray<Row>,
  onClick: (code: string) => void = () => {}
) => (
  <KDataTable
    label="Codes"
    columns={COLUMNS}
    rows={rows.map((row) => ({ ...row }))}
    getRowId={(row) => row.code}
    onRowClick={(row) => onClick(row.code)}
  />
)

const ROWS: ReadonlyArray<Row> = [
  { code: "BBCA", last: 10_000 },
  { code: "BBRI", last: 4_000 },
  { code: "TLKM", last: 3_000 },
]

test("a refresh re-renders only the rows whose figures changed", () => {
  const container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
  act(() => root?.render(table(ROWS)))
  expect(rendered).toEqual(["BBCA", "BBRI", "TLKM"])
  rendered = []
  act(() =>
    root?.render(
      table(ROWS.map((r) => (r.code === "BBRI" ? { ...r, last: 4_010 } : r)))
    )
  )
  expect(rendered).toEqual(["BBRI"])
  expect(container.querySelectorAll("tbody tr")[1]?.textContent).toBe(
    "BBRI4010"
  )
})

test("a row click reaches the newest click handler", () => {
  const clicked: Array<string> = []
  const container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
  act(() => root?.render(table(ROWS, () => clicked.push("old"))))
  act(() => root?.render(table(ROWS, (code) => clicked.push(code))))
  act(() => {
    container
      .querySelectorAll("tbody tr")[2]
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }))
  })
  expect(clicked).toEqual(["TLKM"])
})
