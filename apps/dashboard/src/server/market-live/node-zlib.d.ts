// The Worker's typecheck runs without Node's types; the nodejs_compat flag
// provides `node:zlib`, and the day store (day-store.ts), the sweep brokers
// rows (sweep-brokers.ts) and the zip reader (../holdings/zip.ts) use these.
declare module "node:zlib" {
  export function gzipSync(data: string | Uint8Array): Uint8Array
  export function gunzipSync(data: Uint8Array): Uint8Array
  export function inflateRawSync(
    data: Uint8Array,
    options: { readonly maxOutputLength: number }
  ): Uint8Array
}
