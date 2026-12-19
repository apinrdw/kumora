// Decision: the Worker is typechecked without Node's types
// (apps/dashboard/docs/adr/0163-the-worker-is-typechecked-without-nodes-types.md)

// The `node:*` functions the Worker calls, from nodejs_compat, and only those.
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

declare module "node:crypto" {
  interface Hash {
    readonly update: (data: Uint8Array) => Hash
    readonly digest: (encoding: "hex") => string
  }
  export function createHash(algorithm: "md5" | "sha256"): Hash
}
