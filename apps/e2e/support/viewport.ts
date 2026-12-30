import type { Page } from "@playwright/test"

/**
 * Resizes `page`, then waits two frames, in which the page's media queries and
 * resize observers have answered: a check after it never reads the last
 * width's arrangement.
 */
export async function resizeTo(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done))
      )
  )
}
