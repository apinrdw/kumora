import { expect, type Page, type Request } from "@playwright/test"

/** How long a page asks for nothing new before its requests count as over. */
const QUIET_MS = 500

/**
 * Follows `page`'s requests from here on, and waits until each one is answered
 * or has failed. Not Playwright's `networkidle`, which waits for each body to
 * end: the page leaves the body of an expected 404 unread, and then the
 * network may never count as idle (apinrdw/kumora#1390).
 */
export function followRequests(page: Page) {
  const waiting = new Set<Request>()
  let changed = Date.now()
  const over = (request: Request) => {
    waiting.delete(request)
    changed = Date.now()
  }
  page.on("request", (request) => {
    waiting.add(request)
    changed = Date.now()
  })
  page.on("response", (response) => over(response.request()))
  page.on("requestfailed", over)
  return {
    answered: () =>
      expect
        .poll(
          () =>
            Date.now() - changed < QUIET_MS
              ? "still asking"
              : [...waiting].map((request) => request.url()),
          {
            message: "every request of the page is answered",
            // A first load on a busy runner asks for hundreds of dev modules.
            timeout: 30_000,
          }
        )
        .toEqual([]),
  }
}
