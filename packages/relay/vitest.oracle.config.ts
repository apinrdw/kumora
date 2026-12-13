import { defineConfig } from "vitest/config"

// Decision: oracles run apart from the package's suite, through the gap check
// (docs/adr/0027-oracles-test-a-package-s-design-through-the-gap-check.md)
export default defineConfig({ test: { include: ["tests/**/*.oracle.ts"] } })
