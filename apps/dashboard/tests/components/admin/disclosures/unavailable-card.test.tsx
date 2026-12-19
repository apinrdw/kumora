// @vitest-environment happy-dom
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
  useLoaderData,
} from "@tanstack/react-router"
import { WibDate } from "@workspace/relay"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, describe, expect, test, vi } from "vitest"

import { DisclosureUnavailableCard } from "@/components/admin/disclosures/unavailable-card"
import {
  type RetryAttachment,
  useAttachmentRetry,
} from "@/components/admin/disclosures/use-attachment-retry"
import type { RetryOutcome } from "@/server/admin/disclosure-retry"
import type { UnavailableAttachments } from "@/server/disclosures/disclosure-index"
import { DisclosureKey } from "@/server/disclosures/key"

import {
  endedSession,
  sentTo,
  SIGN_IN,
} from "../../../support/ended-session.ts"
import { renderAt } from "../../../support/render-at.tsx"

type Attachment = UnavailableAttachments["attachments"][number]

const D: Attachment = {
  disclosure: DisclosureKey.make("20261102090000-B/2"),
  path: "/StaticData/d.pdf",
  day: WibDate.make("2026-11-02"),
  firstFailedAt: "2026-11-05T03:00:00.000Z",
  unavailableAt: "2026-11-12T03:00:00.000Z",
  lastError: "IDX answered 404",
  lastStatus: 404,
}

// The same path under another disclosure.
const C: Attachment = {
  ...D,
  disclosure: DisclosureKey.make("20261101090000-A/1"),
  day: WibDate.make("2026-11-01"),
  firstFailedAt: "2026-11-03T04:30:00.000Z",
  unavailableAt: "2026-11-10T04:30:00.000Z",
  lastError: "IDX answered 503",
  lastStatus: 503,
}

// The card with the page's own retry.
function Card({
  unavailable,
  inProgress = false,
  retry,
}: {
  unavailable: UnavailableAttachments
  inProgress?: boolean
  retry: RetryAttachment
}) {
  return (
    <DisclosureUnavailableCard
      unavailable={unavailable}
      inProgress={inProgress}
      retry={useAttachmentRetry(retry)}
    />
  )
}

const card = (unavailable: UnavailableAttachments) =>
  renderAt("/", () => (
    <Card
      unavailable={unavailable}
      retry={() => Promise.resolve({ stored: true })}
    />
  ))

const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

describe("the unavailable attachments", () => {
  test("each row names its attachment, when it failed and its last failure, in the order served", async () => {
    const html = text(await card({ total: 2, newly: 0, attachments: [D, C] }))

    for (const part of [
      "/StaticData/d.pdf",
      "20261102090000-B/2",
      "Nov 12, 10:00 WIB",
      "Nov 05, 10:00 WIB",
      "IDX answered 404",
      "20261101090000-A/1",
      "Nov 10, 11:30 WIB",
      "Nov 03, 11:30 WIB",
      "IDX answered 503",
    ])
      expect(html).toContain(part)
    expect(html.indexOf(D.disclosure)).toBeLessThan(html.indexOf(C.disclosure))
  })

  test("says how many there are, and that it shows the newest of them", async () => {
    const html = text(
      await card({ total: 1234, newly: 0, attachments: [D, C] })
    )

    expect(html).toMatch(/Unavailable attachments\s+1234/)
    expect(html).toContain("The newest 2 of 1234 attachments.")
  })

  test("says no run tries them again", async () => {
    expect(text(await card({ total: 1, newly: 0, attachments: [D] }))).toMatch(
      /No run tries (them|these) again\./
    )
  })

  test("says how long they failed", async () => {
    expect(
      text(await card({ total: 1, newly: 0, attachments: [D] }))
    ).toContain("Failed for 7 days.")
  })

  test("is hidden with none", async () => {
    expect(await card({ total: 0, newly: 0, attachments: [] })).not.toContain(
      "Unavailable attachments"
    )
  })
})

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mounted: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const unmount of mounted.splice(0)) await unmount()
})

// The card on a page whose load answers `served.unavailable`, which a test
// changes as the server's index would change.
const mount = async (
  unavailable: UnavailableAttachments,
  retry: RetryAttachment,
  inProgress = false
) => {
  const served = { unavailable, loads: 0 }
  const Page = () => {
    const loaded = useLoaderData({ strict: false }) as typeof served
    return (
      <Card
        unavailable={loaded.unavailable}
        inProgress={inProgress}
        retry={retry}
      />
    )
  }
  const router = createRouter({
    routeTree: createRootRoute({
      loader: () => {
        served.loads += 1
        return { ...served }
      },
      component: Page,
    }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  await router.load()
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  await act(async () => root.render(<RouterProvider router={router} />))
  mounted.push(async () => {
    await act(async () => root.unmount())
    container.remove()
  })
  return {
    served,
    container,
    status: () => container.querySelector('[role="status"]')?.textContent,
    trigger: () =>
      container.querySelector<HTMLButtonElement>("button[aria-expanded]"),
    buttons: () => [
      ...container.querySelectorAll<HTMLButtonElement>("li button"),
    ],
  }
}

const click = (button: HTMLButtonElement | null | undefined) =>
  act(async () => {
    button?.focus()
    button?.click()
  })

// A retry a test settles.
const pendingRetry = () => {
  let resolve: (outcome: RetryOutcome) => void = () => {}
  let reject: (error: unknown) => void = () => {}
  const settled = new Promise<RetryOutcome>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  const retry = vi.fn<RetryAttachment>(() => settled)
  return { retry, resolve, reject }
}

const refusal = (message: string) =>
  Response.json({ error: "Conflict", message }, { status: 409 })

describe("the unavailable attachments' links and Try again", () => {
  test("is closed until opened", async () => {
    const { trigger, container } = await mount(
      { total: 1, newly: 0, attachments: [D] },
      pendingRetry().retry
    )
    expect(trigger()?.getAttribute("aria-expanded")).toBe("false")
    expect(container.querySelector("ul")?.closest("[hidden]")).not.toBeNull()

    await click(trigger())

    expect(trigger()?.getAttribute("aria-expanded")).toBe("true")
    expect(container.querySelector("ul")?.closest("[hidden]")).toBeNull()
  })

  test("each path opens the file on IDX in a new tab", async () => {
    const { container } = await mount(
      {
        total: 2,
        newly: 0,
        attachments: [D, { ...C, path: "@evil.example/x.pdf" }],
      },
      pendingRetry().retry
    )
    const links = [...container.querySelectorAll("a")]
    expect(links.map((link) => link.href)).toEqual([
      "https://www.idx.id/StaticData/d.pdf",
      "https://www.idx.id/@evil.example/x.pdf",
    ])
    for (const link of links) {
      expect(link.target).toBe("_blank")
      expect(link.rel).toBe("noreferrer")
    }
  })

  test("a stored attachment is announced and leaves the list, focus going to the list's trigger", async () => {
    const { retry, resolve } = pendingRetry()
    const { served, status, buttons, trigger, container } = await mount(
      { total: 2, newly: 0, attachments: [D, C] },
      retry
    )
    await click(trigger())
    await click(buttons()[0])

    expect(status()).toBe("Trying /StaticData/d.pdf again…")
    expect(buttons()[0]?.textContent).toContain("Trying again…")
    expect(buttons()[0]?.getAttribute("aria-busy")).toBe("true")
    expect(document.activeElement).toBe(buttons()[0])
    // A second press starts no second try.
    await click(buttons()[0])
    expect(retry).toHaveBeenCalledTimes(1)
    expect(retry).toHaveBeenCalledWith({
      data: { disclosure: D.disclosure, path: D.path },
    })

    served.unavailable = { total: 1, newly: 0, attachments: [C] }
    await act(async () => resolve({ stored: true }))

    await vi.waitFor(() => expect(status()).toBe("Stored /StaticData/d.pdf."))
    expect(container.textContent).not.toContain(D.disclosure)
    expect(buttons()).toHaveLength(1)
    expect(document.activeElement).toBe(trigger())
    // Still open.
    expect(trigger()?.getAttribute("aria-expanded")).toBe("true")
  })

  test("the last one stored hides the list, and is still announced", async () => {
    const { retry, resolve } = pendingRetry()
    const { served, status, buttons, trigger, container } = await mount(
      { total: 1, newly: 0, attachments: [D] },
      retry
    )
    await click(trigger())
    await click(buttons()[0])

    served.unavailable = { total: 0, newly: 0, attachments: [] }
    await act(async () => resolve({ stored: true }))

    await vi.waitFor(() => expect(status()).toBe("Stored /StaticData/d.pdf."))
    expect(container.querySelector("section")).toBeNull()
    expect(document.activeElement).toBe(
      container.querySelector('[role="status"]')
    )
  })

  test("a failed try is announced and shown on its row, which keeps focus and can be tried again", async () => {
    const { retry, resolve } = pendingRetry()
    const { served, status, buttons, trigger, container } = await mount(
      { total: 2, newly: 0, attachments: [D, C] },
      retry
    )
    await click(trigger())
    await click(buttons()[0])

    served.unavailable = {
      total: 2,
      newly: 0,
      attachments: [
        { ...D, lastError: "IDX answered 500", lastStatus: 500 },
        C,
      ],
    }
    await act(async () =>
      resolve({ stored: false, reason: "IDX answered 500" })
    )

    await vi.waitFor(() =>
      expect(status()).toBe(
        "/StaticData/d.pdf. Still unavailable: IDX answered 500"
      )
    )
    const [row, other] = container.querySelectorAll("li")
    expect(row?.textContent).toContain("Still unavailable: IDX answered 500")
    expect(row?.textContent).toContain("Last failureIDX answered 500")
    expect(other?.textContent).not.toContain("Still unavailable:")
    expect(document.activeElement).toBe(buttons()[0])
    expect(buttons()[0]?.textContent).toContain("Try again")
    await click(buttons()[0])
    expect(retry).toHaveBeenCalledTimes(2)
  })

  test("a refused try says the server's refusal, and reads the list again", async () => {
    const { retry, reject } = pendingRetry()
    const { served, status, buttons, trigger } = await mount(
      { total: 1, newly: 0, attachments: [D] },
      retry
    )
    await click(trigger())
    const { loads } = served
    await click(buttons()[0])
    await act(async () => reject(refusal("A run is in progress.")))

    await vi.waitFor(() =>
      expect(status()).toBe(
        "/StaticData/d.pdf. Not tried: A run is in progress."
      )
    )
    expect(served.loads).toBe(loads + 1)
  })

  test("a try that never reached the server says so", async () => {
    const { retry, reject } = pendingRetry()
    const { status, buttons, trigger } = await mount(
      { total: 1, newly: 0, attachments: [D] },
      retry
    )
    await click(trigger())
    await click(buttons()[0])
    await act(async () => reject(new TypeError("Failed to fetch")))

    await vi.waitFor(() =>
      expect(status()).toBe("/StaticData/d.pdf. Couldn't try it again.")
    )
  })

  test("a try after the session ended signs in again", async () => {
    const assign = sentTo()
    const { buttons, trigger } = await mount(
      { total: 1, newly: 0, attachments: [D] },
      endedSession
    )
    await click(trigger())
    await click(buttons()[0])
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(expect.stringMatching(SIGN_IN))
    )
  })

  test("Try again is disabled, and keeps its focus, while a run is in progress, which the list says", async () => {
    const { retry } = pendingRetry()
    const { buttons, trigger, container } = await mount(
      { total: 1, newly: 0, attachments: [D] },
      retry,
      true
    )
    await click(trigger())
    expect(buttons()[0]?.getAttribute("aria-disabled")).toBe("true")
    buttons()[0]?.focus()
    expect(document.activeElement).toBe(buttons()[0])
    expect(container.textContent).toContain(
      "A run is in progress. Try again once it ends."
    )
    await click(buttons()[0])
    expect(retry).not.toHaveBeenCalled()
  })

  test("each button names its attachment and disclosure", async () => {
    const { buttons } = await mount(
      { total: 2, newly: 0, attachments: [D, C] },
      pendingRetry().retry
    )
    expect(buttons().map((button) => button.textContent)).toEqual([
      "Try again /StaticData/d.pdf of 20261102090000-B/2",
      "Try again /StaticData/d.pdf of 20261101090000-A/1",
    ])
  })
})
