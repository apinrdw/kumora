// What Market Ocean's Sonar specs feed the page: books through the relay,
// and, through Playwright, each snapshot's scanner figures and book events
// for a spec's own codes.
import type { Page } from "@playwright/test"

import { stockbitOrderBookFrame } from "./stockbit"

// A book event as the wire carries it, `at` in epoch ms.
type WireEvent = Record<string, unknown> & { code: string; at: number }

/**
 * Every snapshot's scanner figures: a Rp2 B previous day for `codes`, so
 * they clear the default floor; and its book events with `events`, also in
 * the selected code's list when they are its.
 */
export const withFigures = (
  page: Page,
  codes: ReadonlyArray<string>,
  events: (sentAt: number) => ReadonlyArray<WireEvent> = () => []
) =>
  page.routeWebSocket(/\/market-live\/live$/, (socket) => {
    const server = socket.connectToServer()
    server.onMessage((message) => {
      if (typeof message !== "string") return socket.send(message)
      const parsed = JSON.parse(message) as {
        _tag: string
        at: number
        selected: string
        scannerFigures?: Array<[string, ...Array<number | null>]>
        bookEvents?: Array<WireEvent>
        selectedBookEvents?: Array<WireEvent>
      }
      if (parsed._tag === "Snapshot") {
        const made = events(parsed.at)
        parsed.bookEvents = [...(parsed.bookEvents ?? []), ...made].sort(
          (a, b) => a.at - b.at
        )
        // The selected code's, as its book readout lists them.
        parsed.selectedBookEvents = [
          ...(parsed.selectedBookEvents ?? []),
          ...made.filter((event) => event.code === parsed.selected),
        ].sort((a, b) => a.at - b.at)
        const rows = (parsed.scannerFigures ?? []).filter(
          ([code]) => !codes.includes(code)
        )
        for (const code of codes) rows.push([code, null, null, 2e9, 0])
        parsed.scannerFigures = rows
      }
      socket.send(JSON.stringify(parsed))
    })
  })

/**
 * `code`'s book: one bid level and one offer level of `bid` and `offer`
 * lots, at 1,000 and 1,005.
 */
export const bookOf = (code: string, bid: number, offer: number) => [
  stockbitOrderBookFrame(code, "BID", [[1000, 2, bid]]),
  stockbitOrderBookFrame(code, "OFFER", [[1005, 2, offer]]),
]

/** An eaten offer at 1,000 on `code`, `ago` ms before `sentAt`. */
export const eaten = (
  code: string,
  sentAt: number,
  ago: number
): WireEvent => ({
  kind: "eaten",
  code,
  at: sentAt - ago,
  side: "offer",
  price: 1000,
  lots: 500,
  orders: 3,
  share: 0.9,
})
