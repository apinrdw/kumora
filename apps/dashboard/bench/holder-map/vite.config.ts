// Builds the Holder map bench's page (main.tsx) as production does: the
// bench, apps/e2e/bench/holder-map.bench.ts, says how to run it.
import { fileURLToPath } from "node:url"

import tailwindcss from "@tailwindcss/vite"
import viteReact from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

// Lets the bench lift the 1,000 nodes a change is eased at, to time what the
// map would do without it. Its own value holds unless the bench sets one.
const liftable = (): Plugin => ({
  name: "liftable-threshold",
  transform(code, id) {
    if (!id.endsWith("/holder-map/frame-loop.ts")) return undefined
    const own = /(export const MOST_EASED = )([\d_]+)/
    if (!own.test(code))
      return this.error("frame-loop.ts has no MOST_EASED to lift")
    return code.replace(own, "$1(globalThis.__mostEased ?? $2)")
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
