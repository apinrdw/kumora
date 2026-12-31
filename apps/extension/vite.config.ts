import { fileURLToPath } from "node:url"

import { NodeServices } from "@effect/platform-node"
import { parseStage, stageUrl } from "@workspace/deploy"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { Effect } from "effect"
import { defineConfig, type Plugin } from "vite"

import { buildStamp } from "./build-stamp.ts"
import { manifest, optionsPage, scriptEntries } from "./manifest.ts"

// Production's dashboard, the target the relay always sends to.
const productionDashboard = Effect.runSync(
  Effect.orDie(
    Effect.flatMap(parseStage("production"), (stage) =>
      stageUrl("dashboard", stage)
    )
  )
)

const repoRoot = fileURLToPath(new URL("../..", import.meta.url))

// Writes dist/manifest.json from manifest.ts, stamped anew on each rebuild of
// `vite build --watch` too.
const manifestPlugin = (): Plugin => ({
  name: "kumora-extension-manifest",
  async generateBundle() {
    const stamp = await Effect.runPromise(
      Effect.provide(buildStamp(repoRoot), NodeServices.layer)
    )
    this.emitFile({
      type: "asset",
      fileName: "manifest.json",
      source: JSON.stringify(manifest(productionDashboard, stamp), null, 2),
    })
  },
})

export default defineConfig({
  plugins: [react(), tailwindcss(), manifestPlugin()],
  define: {
    __PRODUCTION_DASHBOARD__: JSON.stringify(productionDashboard),
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // No minifying. The owner loads dist unpacked and reads its
    // stack traces in chrome://extensions.
    minify: false,
    rolldownOptions: {
      input: { ...scriptEntries, options: optionsPage },
      output: {
        // The manifest names the scripts, so their names carry no hash.
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
})
