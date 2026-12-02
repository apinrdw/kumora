// What reading a zip entry takes of a process running workerd, which the
// heap tests (bounded-heap.ts) can't see: they run in Node, and workerd may
// inflate off the heap. Linux alone tells a process's peak (/proc).
// Decision: node:zlib's output cap, as DecompressionStream takes uncounted memory
// (apps/dashboard/docs/adr/0045-a-holdings-parse-fits-a-bounded-heap.md)
import { constants, deflateRawSync } from "node:zlib"

import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Effect, FileSystem, Path, Schedule } from "effect"
import { compatibilityDate } from "workerd"

import { MAX_ENTRY_BYTES } from "@/server/holdings/zip"

import { bundleWorker, freePort, serveWorkerd } from "../workerd"
import { zipOfRaw } from "./zip-of.ts"

const MIB = 1024 * 1024
const NAME = "xl/worksheets/sheet1.xml"

// A zip of one entry that inflates to `mib` MiB of spaces: a deflated MiB
// flushed whole, so it repeats, then an empty last block. Deflating 1 GiB
// itself would hold it here.
const zipOfMib = (mib: number) => {
  const chunk = deflateRawSync(new Uint8Array(MIB).fill(0x20), {
    finishFlush: constants.Z_FULL_FLUSH,
  })
  const last = deflateRawSync(new Uint8Array(0))
  const data = Buffer.concat([
    ...Array.from({ length: mib }, () => chunk),
    last,
  ])
  return zipOfRaw([[NAME, data, mib * MIB]])
}

const config = (
  port: number
) => `using Workerd = import "/workerd/workerd.capnp";

const config :Workerd.Config = (
  services = [ (name = "main", worker = .zip) ],
  sockets = [ (name = "http", address = "127.0.0.1:${port}", http = (), service = "main") ],
);

const zip :Workerd.Worker = (
  modules = [ (name = "worker", esModule = embed "out/worker.js") ],
  compatibilityDate = "${compatibilityDate}",
);
`

// What a fresh workerd answers to `zip`, and the most memory its process
// held by then.
const readInWorkerd = Effect.fnUntraced(function* (
  zip: Uint8Array<ArrayBuffer>
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dir = yield* fs.makeTempDirectoryScoped({ prefix: "zip-workerd-" })
  yield* bundleWorker(
    "tests/server/holdings/zip-worker.ts",
    path.join(dir, "out")
  )
  const port = yield* freePort
  yield* fs.writeFileString(path.join(dir, "config.capnp"), config(port))
  const { pid } = yield* serveWorkerd(dir)
  const answer = yield* Effect.tryPromise(() =>
    fetch(`http://127.0.0.1:${port}`, { method: "POST", body: zip })
  ).pipe(
    Effect.retry({ schedule: Schedule.spaced("100 millis"), times: 100 }),
    Effect.flatMap((response) => Effect.promise(() => response.text()))
  )
  const status = yield* fs.readFileString(`/proc/${pid}/status`)
  const peakKib = /^VmHWM:\s+(\d+) kB$/m.exec(status)?.[1]
  return { answer, peakMib: Number(peakKib) / 1024 }
})

layer(NodeServices.layer, { excludeTestServices: true })(
  "a zip entry in workerd",
  (it) => {
    // ADR 0045 has what each inflater took: 256 is well over one's peak and
    // under the other's.
    it.effect(
      "that inflates to 1 GiB is refused before it takes 256 MiB",
      () =>
        Effect.gen(function* () {
          const { answer, peakMib } = yield* readInWorkerd(
            yield* zipOfMib(1024)
          )
          assert.strictEqual(
            answer,
            `${NAME} inflates past ${MAX_ENTRY_BYTES} bytes`
          )
          assert.isBelow(peakMib, 256)
        }),
      30_000
    )
  }
)
