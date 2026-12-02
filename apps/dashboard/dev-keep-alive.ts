import type { Plugin } from "vite"

// The dev server's idle keep-alive sockets stay open for 65 s. Its runtime's
// default closes one after 5 s (plus a 1 s buffer), and an e2e request
// context that sends on a pooled socket just as it closes fails with
// ECONNRESET, which Playwright doesn't retry (apinrdw/kumora#888). No spec
// sits idle for a minute. Dev serving only: `configureServer` never runs in a
// build, so the deployed Worker is untouched.
const KEEP_ALIVE_MS = 65_000

export const devKeepAlive = (): Plugin => ({
  name: "kumora:dev-keep-alive",
  configureServer({ httpServer }) {
    if (!httpServer || !("keepAliveTimeout" in httpServer)) return
    httpServer.keepAliveTimeout = KEEP_ALIVE_MS
    // Must stay above keepAliveTimeout, or a reused socket is torn down
    // waiting for the next request's headers.
    httpServer.headersTimeout = KEEP_ALIVE_MS + 1_000
  },
})
