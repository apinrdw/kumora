// A body's SHA-256 as it streams through, as lowercase hex. Apart from
// hash.ts, which hashes a whole buffer, for md5.ts's reason: node:crypto
// stays out of the browser. Web Crypto's digest takes no body a part at a
// time, and workerd's crypto.DigestStream, which does, is Cloudflare's own:
// Node, where the tests run, has none, while node:crypto's createHash runs
// in both (nodejs_compat).
import { Effect, Stream } from "effect"
import { createHash } from "node:crypto"

// `body`, hashing each chunk as it passes, and its hash once it has passed
// whole. Each call hashes afresh.
export const sha256Streaming = <E>(body: Stream.Stream<Uint8Array, E>) => {
  const hash = createHash("sha256")
  return {
    body: Stream.tap(body, (chunk) => Effect.sync(() => hash.update(chunk))),
    hex: Effect.sync(() => hash.digest("hex")),
  }
}
