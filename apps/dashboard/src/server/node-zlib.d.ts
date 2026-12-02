// The Worker gets `node:zlib` from the nodejs_compat flag, and its typecheck
// is meant to run without Node's types, so these declare the functions its
// server code calls. Node's types still reach that program through vite's
// own (vite.config.ts), and these merge with them.
declare module "node:zlib" {
  export function gzipSync(data: string | Uint8Array): Uint8Array
  export function gunzipSync(data: Uint8Array): Uint8Array
  export function inflateRawSync(
    data: Uint8Array,
    options: { readonly maxOutputLength: number }
  ): Uint8Array
}
