// An attachment stored before pointers, which the attachment migration run
// moves to its blob just as a reader reads it (ticket apinrdw/kumora#1140):
// its index row names its own key, as an unmoved one's does, and its object
// is a whole copy of its file until the first read of that key, which finds
// the pointer that replaced it.
import { assert } from "@effect/vitest"

import type { MemoryArchiveDb } from "../archive/memory-archive-db.ts"
import type { MemoryBucket } from "../archive/memory-bucket.ts"

// Makes the stored attachment whose path ends in `/<name>` such a copy.
export const movedAsRead = (
  bucket: MemoryBucket,
  db: MemoryArchiveDb,
  name: string
) => {
  const stored = [...bucket.objects].find(([key]) => key.endsWith(`/${name}`))
  assert.isDefined(stored, name)
  const [key, pointer] = stored
  const blob = bucket.objects.get(`blobs/${pointer.customMetadata["sha256"]}`)
  assert.isDefined(blob, name)
  db.database
    .prepare(
      "UPDATE disclosure_attachment SET object_key = ? WHERE path LIKE ?"
    )
    .run(key, `%/${name}`)
  bucket.objects.set(key, { ...blob, customMetadata: {} })
  bucket.failGet = (read) => {
    if (read !== key) return false
    bucket.failGet = undefined
    bucket.objects.set(key, pointer)
    return false
  }
}
