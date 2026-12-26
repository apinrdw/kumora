import type { Locator } from "@playwright/test"
import { expect } from "./test"

/**
 * Waits until `trigger` can open its tooltip: a hover or focus before the page
 * is hydrated opens nothing. A browser's first stock page loads over 500 modules
 * in dev and took more than the default 5 s to hydrate.
 *
 * Only for a trigger joined to its tooltip by a `controller`, which ui-sdk marks
 * once hydrated. One inside its own `<Tooltip>`, as KTooltip's is, has the mark
 * in the server's HTML, so this passes on it before it can open.
 */
export const expectTooltipReady = (trigger: Locator) =>
  expect(trigger).toHaveAttribute("data-slot", "tooltip-trigger", {
    timeout: 20_000,
  })
