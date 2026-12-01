// @vitest-environment happy-dom
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
  useLoaderData,
} from "@tanstack/react-router"
import { WibDate } from "@workspace/relay"
import { act, useRef } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, describe, expect, test, vi } from "vitest"

import { DisclosureNeedsAttention } from "@/components/admin/disclosures/needs-attention"
import { DisclosureUnavailableCard } from "@/components/admin/disclosures/unavailable-card"
import {
  type RetryAttachment,
  useAttachmentRetry,
} from "@/components/admin/disclosures/use-attachment-retry"
import type { RetryOutcome } from "@/server/admin/disclosure-retry"
import type { DisclosureAttention } from "@/server/disclosures/disclosure-status"
import { DisclosureKey } from "@/server/disclosures/key"

// The server function, which a browser calls over HTTP.
const { started } = vi.hoisted(() => ({ started: { runs: 0 } }))
vi.mock("@/server/admin/disclosures.functions", () => ({
  runDisclosuresNowFn: () => {
    started.runs += 1
    return Promise.resolve({ id: "admin-1" })
  },
}))

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const NOW = "2026-12-01T09:31:00.000Z"

const UNREAD = {
  _tag: "Unread",
  since: "2026-12-01T07:49:00.000Z",
  failed: 6,
  error: "IDX's disclosures of 2026-12-01 (id) answered 503",
} as const satisfies DisclosureAttention

const FAILED = {
  _tag: "RunFailed",
  startedAt: "2026-12-01T09:15:00.000Z",
  error: "IDX answered 503",
} as const satisfies DisclosureAttention

const STUCK = {
  _tag: "StuckDay",
  day: WibDate.make("2026-11-28"),
  attachments: {
    total: 7,
    downloads: 6,
    since: "2026-11-29T03:15:00.000Z",
    unavailableFrom: "2026-12-06T03:15:00.000Z",
  },
  unlisted: null,
  paths: [
    {
      day: WibDate.make("2026-11-28"),
      disclosure: DisclosureKey.make("20261128090000-A/1"),
      path: "/StaticData/a.pdf",
      lastError: "IDX answered 404",
      storageError: null,
    },
    {
      day: WibDate.make("2026-11-28"),
      disclosure: DisclosureKey.make("20261128090000-A/1"),
      path: "/StaticData/b.pdf",
      lastError: null,
      storageError: "The bucket's put failed",
    },
  ],
} as const satisfies DisclosureAttention

const UNAVAILABLE = {
  _tag: "Unavailable",
  attachment: {
    disclosure: DisclosureKey.make("20261102090000-B/2"),
    path: "/StaticData/d.pdf",
    day: WibDate.make("2026-11-02"),
    firstFailedAt: "2026-11-22T03:00:00.000Z",
    unavailableAt: "2026-11-29T03:00:00.000Z",
    lastError: "IDX answered 404",
  },
} as const satisfies DisclosureAttention

const SKIPPED = {
  _tag: "SkippedEntries",
  startedAt: "2026-12-01T09:15:00.000Z",
  total: 3,
  skipped: ["IDX listed one entry", "IDX listed one entry"],
} as const satisfies DisclosureAttention

const mounted: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const unmount of mounted.splice(0)) await unmount()
  started.runs = 0
})

// The items over the list at the foot of the page, as the page has them, with
// a load that answers `served.attention`.
const mount = async (
  attention: ReadonlyArray<DisclosureAttention>,
  {
    inProgress = false,
    newlyUnavailable,
    retry = () => Promise.resolve({ stored: true }),
  }: {
    inProgress?: boolean
    newlyUnavailable?: number
    retry?: RetryAttachment
  } = {}
) => {
  const served = { attention }
  function Page() {
    const heading = useRef<HTMLHeadingElement>(null)
    const loaded = useLoaderData({ strict: false }) as typeof served
    const tries = useAttachmentRetry(retry)
    const attachments = loaded.attention.flatMap((each) =>
      each._tag === "Unavailable" ? [each.attachment] : []
    )
    return (
      <>
        <h1 ref={heading} tabIndex={-1}>
          Disclosures
        </h1>
        <DisclosureNeedsAttention
          attention={loaded.attention}
          newlyUnavailable={newlyUnavailable ?? attachments.length}
          now={NOW}
          inProgress={inProgress}
          retry={tries}
          landing={heading}
        />
        <DisclosureUnavailableCard
          unavailable={{
            total: attachments.length,
            newly: attachments.length,
            attachments,
          }}
          inProgress={inProgress}
          retry={tries}
        />
      </>
    )
  }
  const router = createRouter({
    routeTree: createRootRoute({
      loader: () => ({ ...served }),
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
  const list = () => container.querySelector("section")
  return {
    served,
    container,
    items: () => [...(list()?.querySelectorAll(":scope > ul > li") ?? [])],
    buttons: () => [
      ...(list()?.querySelectorAll<HTMLButtonElement>("li button") ?? []),
    ],
    status: () => container.querySelector('[role="status"]')?.textContent,
  }
}

const textOf = (element: Element | undefined) => element?.textContent ?? ""

describe("what needs attention", () => {
  test("shows nothing when nothing does", async () => {
    const { container } = await mount([])
    expect(container.textContent).not.toContain("Needs attention")
  })

  test("is a list of an item per problem, named by its heading", async () => {
    const { container, items } = await mount([
      UNREAD,
      STUCK,
      UNAVAILABLE,
      SKIPPED,
    ])
    expect(container.querySelector("h2")?.textContent).toBe("Needs attention")
    expect(
      items().map((item) => item.querySelector("h3")?.textContent)
    ).toEqual([
      "No run has read IDX's lists since Dec 01, 14:49 WIB",
      "7 attachments of 28 November 2026 are stuck",
      "An attachment of 2 November 2026 became unavailable",
      "3 listing entries were skipped",
    ])
  })

  test("Run now starts a run from each item a run helps", async () => {
    const { buttons } = await mount([UNREAD, STUCK])
    expect(buttons().map((button) => button.textContent)).toEqual([
      "Run now to read IDX's lists",
      "Run now for 28 November 2026",
    ])
    await act(async () => buttons()[0]?.click())
    expect(started.runs).toBe(1)
  })

  test("Run now is refused while a run is in progress", async () => {
    const { buttons, items } = await mount([FAILED], { inProgress: true })
    expect(buttons()[0]?.getAttribute("aria-disabled")).toBe("true")
    expect(textOf(items()[0])).toContain("A run is in progress")
  })

  test("the unread lists say the runs that failed and the last's error", async () => {
    const { items } = await mount([UNREAD])
    expect(textOf(items()[0])).toContain("6 runs failed since.")
    expect(textOf(items()[0])).toContain(UNREAD.error)
  })

  test("the unread lists say that no run ended", async () => {
    const { items } = await mount([
      { ...UNREAD, since: null, failed: 0, error: null },
    ])
    expect(textOf(items()[0])).toContain(
      "No run has read IDX's lists in the last 7 days"
    )
    expect(textOf(items()[0])).toContain("No run has ended since.")
  })

  test("a failed run says its error, or that it recorded none", async () => {
    const { items } = await mount([FAILED])
    expect(textOf(items()[0])).toContain(FAILED.error)
    const none = await mount([{ ...FAILED, error: null }])
    expect(textOf(none.items()[0])).toContain("No error was recorded.")
  })

  test("a stuck day says when its attachments become unavailable, its paths and their errors", async () => {
    const { items } = await mount([STUCK])
    const item = textOf(items()[0])
    expect(item).toContain("First failed Nov 29, 10:15 WIB.")
    expect(item).toContain(
      "The first attachment becomes unavailable at its first failed download from Dec 06, 10:15 WIB."
    )
    expect(item).toContain(
      "1 other file failed to be stored, which every run tries again."
    )
    expect(
      [...(items()[0]?.querySelectorAll("li") ?? [])].map(
        (row) => row.textContent
      )
    ).toEqual([
      "/StaticData/a.pdf: IDX answered 404",
      "/StaticData/b.pdf: Not stored: The bucket's put failed",
    ])
    expect(item).toContain("5 more in the day's detail.")
  })

  test("a stuck day says an attachment past its date, and a file storage refuses", async () => {
    const { attachments } = STUCK
    const past = await mount([
      {
        ...STUCK,
        attachments: {
          ...attachments,
          total: 1,
          downloads: 1,
          unavailableFrom: "2026-12-01T09:31:00.000Z",
        },
      },
    ])
    expect(textOf(past.items()[0])).toContain(
      "The attachment becomes unavailable at its next failed download."
    )
    const refused = await mount([
      {
        ...STUCK,
        attachments: { ...attachments, downloads: 0, unavailableFrom: null },
      },
    ])
    expect(textOf(refused.items()[0])).toContain(
      "Storing failed, not the download: every run tries again."
    )
  })

  test("a day named since the first day kept says how long at least, never a date", async () => {
    const { items } = await mount([
      {
        ...STUCK,
        attachments: null,
        unlisted: {
          since: null,
          days: 28,
          last: "2026-12-01T09:15:00.000Z",
          message: "IDX answered 500",
        },
        paths: [],
      },
    ])
    expect(textOf(items()[0])).toContain(
      "Runs couldn't list the day for at least 28 days, last on Dec 01, 16:15 WIB"
    )
  })

  test("a day that can't be listed says since when and why", async () => {
    const { items } = await mount([
      {
        ...STUCK,
        attachments: null,
        unlisted: {
          since: "2026-11-29T03:15:00.000Z",
          days: 2,
          last: "2026-12-01T09:15:00.000Z",
          message: "IDX answered 500",
        },
        paths: [],
      },
    ])
    const item = textOf(items()[0])
    expect(item).toContain("28 November 2026 can't be listed")
    expect(item).toContain(
      "Runs couldn't list the day from Nov 29, 10:15 WIB to Dec 01, 16:15 WIB"
    )
    expect(item).toContain("IDX answered 500")
  })

  test("skipped entries have no action, and say why", async () => {
    const { items, buttons } = await mount([SKIPPED])
    expect(buttons()).toEqual([])
    expect(textOf(items()[0])).toContain("it needs a code change")
    expect(items()[0]?.querySelectorAll("li")).toHaveLength(2)
    expect(textOf(items()[0])).toContain("The first 2 of 3.")
  })

  test("a newly unavailable attachment opens on IDX", async () => {
    const { items } = await mount([UNAVAILABLE])
    expect(items()[0]?.querySelector("a")?.href).toBe(
      "https://www.idx.id/StaticData/d.pdf"
    )
    expect(textOf(items()[0])).toContain("IDX answered 404")
  })

  test("a list of newly unavailable attachments that is cut says so", async () => {
    const { items } = await mount([UNAVAILABLE, SKIPPED], {
      newlyUnavailable: 150,
    })
    expect(items().map(textOf).at(-1)).toBe(
      "The newest 1 of 150 attachments that became unavailable."
    )
    const whole = await mount([UNAVAILABLE])
    expect(textOf(whole.container)).not.toContain("The newest")
  })

  // A retry a test settles.
  const pending = () => {
    let settle: (outcome: RetryOutcome) => void = () => {}
    const settled = new Promise<RetryOutcome>((resolve) => {
      settle = resolve
    })
    return { retry: vi.fn<RetryAttachment>(() => settled), settle }
  }

  test("Try again stores it, announces it, and leaves the focus on the h1", async () => {
    const { retry, settle } = pending()
    const { served, buttons, status, items, container } = await mount(
      [UNAVAILABLE],
      { retry }
    )
    const [button] = buttons()
    await act(async () => {
      button?.focus()
      button?.click()
    })
    expect(retry).toHaveBeenCalledWith({
      data: {
        disclosure: UNAVAILABLE.attachment.disclosure,
        path: "/StaticData/d.pdf",
      },
    })
    // The list's button is under the same try.
    expect(container.querySelectorAll('[aria-busy="true"]')).toHaveLength(2)
    await act(async () => button?.click())
    expect(retry).toHaveBeenCalledTimes(1)

    served.attention = []
    await act(async () => settle({ stored: true }))

    await vi.waitFor(() => expect(status()).toBe("Stored /StaticData/d.pdf."))
    expect(items()).toEqual([])
    expect(document.activeElement).toBe(container.querySelector("h1"))
  })

  test("a failed try says so on the item, which keeps the focus", async () => {
    const { retry, settle } = pending()
    const { buttons, items, status } = await mount([UNAVAILABLE], { retry })
    const [button] = buttons()
    await act(async () => {
      button?.focus()
      button?.click()
    })
    await act(async () => settle({ stored: false, reason: "IDX answered 500" }))
    await vi.waitFor(() =>
      expect(status()).toBe(
        "/StaticData/d.pdf. Still unavailable: IDX answered 500"
      )
    )
    expect(textOf(items()[0])).toContain("Still unavailable: IDX answered 500")
    expect(document.activeElement).toBe(button)
  })
})
