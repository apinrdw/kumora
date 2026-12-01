// Builds the Investor Harbor bench's page (main.tsx) as production does: the
// bench, apps/e2e/bench/investor-harbor.bench.ts, says how to run it.
import { fileURLToPath } from "node:url"

import tailwindcss from "@tailwindcss/vite"
import viteReact from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

// Lets the bench lift the most nodes each ease is run at, to time what the map
// would do without them. Their own values hold unless the bench sets one. The
// declaration it rewrites by this regex, frame-loop.ts's, names this; an older
// commit's is one number for all.
// The bench sets `__mostEased`.
const liftable = (): Plugin => ({
  name: "liftable-threshold",
  transform(code, id) {
    if (!id.endsWith("/investor-harbor/frame-loop.ts")) return undefined
    const own = /export const MOST_EASED = (?:\{[^}]*\}|[\d_]+)/
    if (!own.test(code))
      return this.error("frame-loop.ts has no MOST_EASED to lift")
    return code.replace(own, (declared) =>
      declared
        .replace(/\/\/.*/g, "")
        .replace(/\b\d[\d_]*/g, "(globalThis.__mostEased ?? $&)")
    )
  },
})

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  resolve: {
    alias: {
      "@/": fileURLToPath(new URL("../../src/", import.meta.url)),
    },
    tsconfigPaths: true,
  },
  plugins: [{ ...liftable(), enforce: "pre" }, tailwindcss(), viteReact()],
  build: { outDir: "dist", emptyOutDir: true },
  preview: { strictPort: true },
})
