import { Effect } from "effect"

const deflated = (bytes: Uint8Array<ArrayBuffer>) =>
  Effect.promise(() =>
    new Response(
      new Blob([bytes])
        .stream()
        .pipeThrough(new CompressionStream("deflate-raw"))
    ).bytes()
  )

// An entry's name, its deflated data, and the bytes that inflates to.
type DeflatedFile = readonly [
  name: string | Uint8Array,
  data: Uint8Array,
  size: number,
]

// A zip of each `[name, bytes]` entry, deflated, in order. A name given as
// bytes is written as is.
export const zipOf = (
  files: ReadonlyArray<readonly [string | Uint8Array, Uint8Array<ArrayBuffer>]>
) =>
  Effect.flatMap(
    Effect.forEach(files, ([name, bytes]) =>
      Effect.map(deflated(bytes), (data): DeflatedFile => [
        name,
        data,
        bytes.length,
      ])
    ),
    zipOfDeflated
  )

// A zip of entries already deflated, whatever their data is.
export const zipOfDeflated = (files: ReadonlyArray<DeflatedFile>) =>
  Effect.sync(() => {
    const locals: Array<Uint8Array> = []
    const centrals: Array<Uint8Array> = []
    let offset = 0
    for (const [fileName, data, size] of files) {
      const name =
        typeof fileName === "string"
          ? new TextEncoder().encode(fileName)
          : fileName
      const local = new Uint8Array(30 + name.length + data.length)
      const localView = new DataView(local.buffer)
      localView.setUint32(0, 0x04034b50, true)
      localView.setUint16(8, 8, true)
      localView.setUint32(18, data.length, true)
      localView.setUint32(22, size, true)
      localView.setUint16(26, name.length, true)
      local.set(name, 30)
      local.set(data, 30 + name.length)
      const central = new Uint8Array(46 + name.length)
      const centralView = new DataView(central.buffer)
      centralView.setUint32(0, 0x02014b50, true)
      centralView.setUint16(10, 8, true)
      centralView.setUint32(20, data.length, true)
      centralView.setUint32(24, size, true)
      centralView.setUint16(28, name.length, true)
      centralView.setUint32(42, offset, true)
      central.set(name, 46)
      locals.push(local)
      centrals.push(central)
      offset += local.length
    }
    const centralLength = centrals.reduce((sum, part) => sum + part.length, 0)
    const end = new Uint8Array(22)
    const endView = new DataView(end.buffer)
    endView.setUint32(0, 0x06054b50, true)
    endView.setUint16(8, files.length, true)
    endView.setUint16(10, files.length, true)
    endView.setUint32(12, centralLength, true)
    endView.setUint32(16, offset, true)
    const zip = new Uint8Array(offset + centralLength + end.length)
    let at = 0
    for (const part of [...locals, ...centrals, end]) {
      zip.set(part, at)
      at += part.length
    }
    return zip
  })
