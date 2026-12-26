import type { Locator } from "@playwright/test"
import { expect } from "./test"

/**
 * Waits until `trigger` opens its tooltip: ui-sdk marks its triggers once the
 * page is hydrated, and a hover or focus before that opens nothing. A browser's
 * first stock page loads over 500 modules in dev and took more than the default
 * 5 s to hydrate.
 */
export const expectTooltipReady = (trigger: Locator) =>
  expect(trigger).toHaveAttribute("data-slot", "tooltip-trigger", {
    timeout: 20_000,
  })
