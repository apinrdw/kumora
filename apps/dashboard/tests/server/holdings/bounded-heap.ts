import { fileURLToPath } from "node:url"
import { Worker } from "node:worker_threads"

import { Effect } from "effect"
import { build } from "vite"

// Decision: a report's parse is bounded to fit 40 MiB of the Worker's heap
// (apps/dashboard/docs/adr/0045-a-holdings-parse-fits-a-bounded-heap.md)
export const PARSE_HEAP_MIB = 40

export type Report =
  | "ksei"
  | "ksei-probe"
  | "classification"
  | "investor-type"
  | "above-1"
  | "above-5"

// What the worker thread `worker` posts when handed `data`, its heap stopped
// at `mib`. Work past it fails with the worker's out-of-memory error. The
// young generation is fixed: V8 sizes it from the heap limit otherwise, so
// on Node 26 a derive passed at 72 MiB, failed at 80 and passed at 96.
export const inBoundedHeap = (worker: URL, data: unknown, mib: number) =>
  Effect.callback<string, Error>((resume) => {
    const thread = new Worker(worker, {
      workerData: data,
      resourceLimits: {
        maxOldGenerationSizeMb: mib,
        maxYoungGenerationSizeMb: 16,
      },
    })
    thread.once("message", (message: string) => resume(Effect.succeed(message)))
    thread.once("error", (error) => resume(Effect.fail(error)))
    return Effect.promise(() => thread.terminate())
  })

// The worker `entry` and all it imports as one module, a `data:` URL that
// inBoundedHeap runs: a worker that renders components, which plain Node
// can't load (JSX, `@/`), or one that parses at PARSE_HEAP_MIB. React's
// production build is in it, the one a Worker runs.
export const bundled = (entry: URL) =>
  Effect.promise(() =>
    build({
      configFile: false,
      logLevel: "silent",
      root: fileURLToPath(new URL("../../../", import.meta.url)),
      resolve: { tsconfigPaths: true },
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      // Vitest's NODE_ENV would pick React's development JSX.
      oxc: { jsx: { runtime: "automatic", development: false } },
      ssr: { noExternal: true },
      build: {
        ssr: fileURLToPath(entry),
        write: false,
        minify: false,
        rolldownOptions: {
          // The bridge imports it when a request runs, which none does here.
          external: ["cloudflare:workers"],
          output: { codeSplitting: false },
        },
      },
    })
  ).pipe(
    Effect.map((built) => {
      const [{ output }] = [built].flat() as Array<{
        output: ReadonlyArray<{ type: string; code?: string }>
      }>
      const code = output.find(({ type }) => type === "chunk")?.code ?? ""
      return new URL(
        `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
      )
    })
  )

// Runs the parse worker `entry` on what it is handed, its heap stopped at
// PARSE_HEAP_MIB. It is bundled, once per test file: loaded module by module,
// Node kept 27 MB of `effect` and the parsers it doesn't use, more than the
// largest parse itself takes, and the tests ran out of memory at random when
// the machine was busy (apinrdw/kumora#1148).
export const atParseHeap = (entry: URL) => {
  const worker = Effect.runSync(Effect.cached(bundled(entry)))
  return (data: unknown) =>
    Effect.flatMap(worker, (url) => inBoundedHeap(url, data, PARSE_HEAP_MIB))
}

const parse = atParseHeap(new URL("./parse-worker.ts", import.meta.url))

// What parsing `bytes` as `report` posts (parse-worker.ts).
export const parseInBoundedHeap = (report: Report, bytes: Uint8Array) =>
  parse({ report, bytes })
