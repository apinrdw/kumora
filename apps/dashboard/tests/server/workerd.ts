// Runs a Worker in the installed workerd, for what only workerd shows: the
// rows its SQL cursors count (market-live/workerd.ts), the memory it takes off
// the heap (holdings/zip.workerd.test.ts), and how one request waits on
// another's promise (shared-promise.workerd.test.ts).
import { createServer } from "node:net"

import { Effect, FileSystem, Path } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { build } from "vite"
import workerdBinary, { compatibilityDate } from "workerd"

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

const bareConfig = (
  port: number
) => `using Workerd = import "/workerd/workerd.capnp";

const config :Workerd.Config = (
  services = [ (name = "main", worker = .bare) ],
  sockets = [ (name = "http", address = "127.0.0.1:${port}", http = (), service = "main") ],
);

const bare :Workerd.Worker = (
  modules = [ (name = "worker", esModule = embed "out/worker.js") ],
  compatibilityDate = "${compatibilityDate}",
);
`

// A fresh workerd serving the module `entry`, a path from the dashboard's
// root, with no bindings.
export const serveBareWorker = Effect.fnUntraced(function* (entry: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dir = yield* fs.makeTempDirectoryScoped({ prefix: "bare-workerd-" })
  yield* bundleWorker(entry, path.join(dir, "out"))
  const port = yield* freePort
  yield* fs.writeFileString(path.join(dir, "config.capnp"), bareConfig(port))
  const { pid } = yield* serveWorkerd(dir)
  return { pid, url: `http://127.0.0.1:${port}` }
})
