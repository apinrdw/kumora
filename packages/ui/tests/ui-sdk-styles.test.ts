import { readFileSync } from "node:fs"
import { createRequire } from "node:module"

import { expect, test } from "vitest"

const styles = readFileSync(
  createRequire(import.meta.url).resolve("@ui-sdk/core/web.css"),
  "utf8"
).replace(/\/\*[\s\S]*?\*\//g, "")

// `.a :has(> svg)` has the browser ask every element of the page what it
// holds, and, beside Tailwind's `group-has-*`, style all that is round an
// inserted element again.
// `:is(.a *):has(> svg)` matches the same elements, and asks only those in
// `.a`.
//
// Decision: ui-sdk's costly :has() rule is narrowed in a pnpm patch
// (docs/adr/0029-ui-sdk-s-costly-has-rule-is-narrowed-in-a-pnpm-patch.md)
test("no ui-sdk rule asks every element of the page what it holds", () => {
  expect(styles).toContain('[data-slot="command-input"]')
  expect(styles.match(/^.*[^\s>+~,({}]\s+:has\(.*$/gm) ?? []).toEqual([])
})
