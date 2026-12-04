// The Investor Harbor bench's own config: a production build of one page, no app,
// no accounts. No workflow runs it, so it stays off CI, as the repaint bench
// does; `vp run bench:investor-harbor` does.
import { defineConfig } from "@playwright/test"
import path from "node:path"

const {
  INVESTOR_HARBOR_BENCH_PAGE,
  INVESTOR_HARBOR_BENCH_PORT = "4188",
  // The page's width and its device pixel ratio: 2635 and 2, the map of a
  // 5K screen's (apinrdw/kumora#869), with its height 2034.
  INVESTOR_HARBOR_BENCH_WIDTH = "1280",
  INVESTOR_HARBOR_BENCH_DPR = "1",
  INVESTOR_HARBOR_BENCH_HEIGHT = "480",
} = process.env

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
    baseURL: `http://localhost:${INVESTOR_HARBOR_BENCH_PORT}`,
    // The frame on screen whole, with the page's room round it.
    viewport: {
      width: Number(INVESTOR_HARBOR_BENCH_WIDTH),
      height: Math.max(800, Number(INVESTOR_HARBOR_BENCH_HEIGHT) + 320),
    },
    deviceScaleFactor: Number(INVESTOR_HARBOR_BENCH_DPR),
  },
  webServer: {
    command: `vp exec vite build && vp exec vite preview --port ${INVESTOR_HARBOR_BENCH_PORT}`,
    cwd:
      INVESTOR_HARBOR_BENCH_PAGE ??
      path.resolve(
        import.meta.dirname,
        "../../dashboard/bench/investor-harbor"
      ),
    url: `http://localhost:${INVESTOR_HARBOR_BENCH_PORT}`,
    timeout: 120_000,
  },
})
