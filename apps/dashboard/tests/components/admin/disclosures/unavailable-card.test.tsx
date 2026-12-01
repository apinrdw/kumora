import { WibDate } from "@workspace/relay"
import { describe, expect, test } from "vitest"

import { DisclosureUnavailableCard } from "@/components/admin/disclosures/unavailable-card"
import type { UnavailableAttachments } from "@/server/disclosures/disclosure-index"
import { DisclosureKey } from "@/server/disclosures/key"

import { renderAt } from "../../../support/render-at.tsx"

type Attachment = UnavailableAttachments["attachments"][number]

const D: Attachment = {
  disclosure: DisclosureKey.make("20261102090000-B/2"),
  path: "/StaticData/d.pdf",
  day: WibDate.make("2026-11-02"),
  firstFailedAt: "2026-11-05T03:00:00.000Z",
  unavailableAt: "2026-11-12T03:00:00.000Z",
  lastError: "IDX answered 404",
}

// The same path under another disclosure.
const C: Attachment = {
  ...D,
  disclosure: DisclosureKey.make("20261101090000-A/1"),
  day: WibDate.make("2026-11-01"),
  firstFailedAt: "2026-11-03T04:30:00.000Z",
  unavailableAt: "2026-11-10T04:30:00.000Z",
  lastError: "IDX answered 503",
}

const card = (unavailable: UnavailableAttachments) =>
  renderAt("/", () => <DisclosureUnavailableCard unavailable={unavailable} />)

const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

describe("the unavailable attachments", () => {
  test("each row names its attachment, when it failed and its last failure, in the order served", async () => {
    const html = text(await card({ total: 2, attachments: [D, C] }))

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
    const html = text(await card({ total: 1234, attachments: [D, C] }))

    expect(html).toMatch(/Unavailable attachments\s+1234/)
    expect(html).toContain("The newest 2 of 1234 attachments.")
  })

  test("says no run tries them again", async () => {
    expect(text(await card({ total: 1, attachments: [D] }))).toMatch(
      /No run tries (them|these) again\./
    )
  })
})
