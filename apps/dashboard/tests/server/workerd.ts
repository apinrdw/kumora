// Runs a Worker in the installed workerd, for what only workerd shows: the
// rows its SQL cursors count (market-live/workerd.ts), and the memory it
// takes off the heap (holdings/zip.workerd.test.ts).
import { createServer } from "node:net"

import { Effect } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { build } from "vite"
import workerdBinary from "workerd"

// The module `entry`, a path from the dashboard's root, as one ES module,
// `worker.js` in `outDir`, Node built-ins and `cloudflare:` modules left to
// workerd.
export const bundleWorker = (entry: string, outDir: string) =>
  Effect.promise(() =>
    build({
      configFile: false,
      root: `${import.meta.dirname}/../..`,
      logLevel: "error",
      publicDir: false,
      resolve: {
        tsconfigPaths: true,
        conditions: ["workerd", "worker", "module", "import"],
      },
      ssr: { target: "webworker", noExternal: true },
      build: {
        ssr: entry,
        outDir,
        emptyOutDir: true,
        minify: false,
        target: "esnext",
        rollupOptions: {
          external: [/^cloudflare:/, /^node:/],
          output: { entryFileNames: "worker.js" },
        },
      },
    })
  )

// A port no socket holds right now.
export const freePort = Effect.callback<number>((resume) => {
  const server = createServer()
  server.listen(0, "127.0.0.1", () => {
    const address = server.address()
    const port =
      typeof address === "object" && address !== null ? address.port : 0
    server.close(() => resume(Effect.succeed(port)))
  })
})

// workerd serving `config.capnp` of `dir`, stopped with the scope. It takes
// a moment to listen.
export const serveWorkerd = Effect.fnUntraced(function* (dir: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  return yield* spawner.spawn(
    ChildProcess.make(workerdBinary, ["serve", "config.capnp"], {
      cwd: dir,
      stdout: "ignore",
      stderr: "inherit",
    })
  )
})
