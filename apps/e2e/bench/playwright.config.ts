// The Holder map bench's own config: a production build of one page, no app,
// no accounts. No workflow runs it, so it stays off CI, as the repaint bench
// does; `vp run bench:holder-map` does.
import { defineConfig } from "@playwright/test"
import path from "node:path"

const { HOLDER_MAP_BENCH_PAGE, HOLDER_MAP_BENCH_PORT = "4188" } = process.env

export default defineConfig({
  testDir: ".",
  testMatch: /\.bench\.ts$/,
  workers: 1,
  retries: 0,
  timeout: 600_000,
  reporter: "list",
  outputDir: "../test-results",
  use: {
    browserName: "chromium",
    baseURL: `http://localhost:${HOLDER_MAP_BENCH_PORT}`,
    viewport: { width: 1280, height: 800 },
  },
  webServer: {
    command: `vp exec vite build && vp exec vite preview --port ${HOLDER_MAP_BENCH_PORT}`,
    cwd:
      HOLDER_MAP_BENCH_PAGE ??
      path.resolve(import.meta.dirname, "../../dashboard/bench/holder-map"),
    url: `http://localhost:${HOLDER_MAP_BENCH_PORT}`,
    timeout: 120_000,
  },
})
