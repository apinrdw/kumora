import type { Page } from "@playwright/test"

/**
 * Answers `files`, a page's, a Stock page tab's or a chart's, as a Release that
 * removed them does, until the page loads again, when it asks for the new
 * Release's. Counts the page's loads and the missing files.
 */
export const removeChartFiles = async (page: Page, files: RegExp) => {
  const seen = { loads: 0, missing: 0 }
  // By the document's response: a page shows what the server rendered, and can
  // ask for its files, before `domcontentloaded`.
  page.on("response", (response) => {
    const request = response.request()
    if (
      request.isNavigationRequest() &&
      request.frame() === page.mainFrame() &&
      response.ok()
    )
      seen.loads += 1
  })
  await page.route(files, (route) => {
    if (seen.loads > 1) return route.fallback()
    seen.missing += 1
    return route.fulfill({ status: 404, body: "" })
  })
  return seen
}
