// @vitest-environment happy-dom
import { act } from "react"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { expect, test } from "vitest"

import { DisclosureFilters } from "@/components/admin/disclosures/disclosure-list"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const filters = (
  <DisclosureFilters search={{}} retired={[]} onFilter={() => {}} />
)

// Each filter by its label, with whether it is disabled.
const disabled = (container: HTMLElement) =>
  Object.fromEntries(
    [...container.querySelectorAll("label")].map((label) => [
      label.textContent,
      container
        .querySelector(`[id="${label.htmlFor}"]`)
        ?.hasAttribute("disabled"),
    ])
  )

const every = (is: boolean) => ({
  Category: is,
  "Stock code": is,
  Title: is,
  From: is,
  Through: is,
})

// What is typed earlier would be lost: Enter in a filter would reload the
// page without it.
test("the filters are disabled until the page hydrates", async () => {
  const container = document.body.appendChild(document.createElement("div"))
  container.innerHTML = renderToString(filters)
  expect(disabled(container)).toEqual(every(true))

  const root = await act(() => hydrateRoot(container, filters))
  expect(disabled(container)).toEqual(every(false))

  await act<void>(() => root.unmount())
  container.remove()
})
