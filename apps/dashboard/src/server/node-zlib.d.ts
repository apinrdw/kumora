// nodejs_compat provides `node:zlib` at runtime. The Worker's program is meant
// to typecheck without Node's types, and for that case these declare the
// functions the Worker calls. Today Node's types still reach the program through
// vite's declarations (vite.config.ts is in the tsconfig) and merge with these,
// so these narrow nothing until that leak is closed.
declare module "node:zlib" {
  export function gzipSync(data: string | Uint8Array): Uint8Array
  export function gunzipSync(data: Uint8Array): Uint8Array
  export function inflateSync(
    data: Uint8Array,
    options: { readonly maxOutputLength: number }
  ): Uint8Array
  export function inflateRawSync(
    data: Uint8Array,
    options: { readonly maxOutputLength: number }
  ): Uint8Array
}
