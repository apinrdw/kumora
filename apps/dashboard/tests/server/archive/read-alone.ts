// A part of an admin page's ArchiveDb read, in a batch of its own, as a
// test reads one part without the page around it.
import { Effect } from "effect"

import { ArchiveDb } from "@/server/archive/archive-db"
import type { PageRead } from "@/server/archive/page-read"

export const readAlone = <A, E, R>(part: PageRead<A, E, R>) =>
  Effect.flatMap(ArchiveDb, (db) =>
    Effect.flatMap(db.batch(part.statements), part.read)
  )
