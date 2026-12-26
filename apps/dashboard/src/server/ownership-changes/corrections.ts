// Which ownership changes are corrections. HoldingsDb keeps no title, so one is
// told from its disclosure's Indonesian title in ArchiveDb, by the markers the
// categorizer strips (../disclosures/disclosure-category.ts): no column to
// migrate or backfill, and a title read later tags its change at once.
import { Effect, Schema } from "effect"

import { ArchiveDb } from "../archive/archive-db.ts"
import { decodeRows } from "../d1.ts"
import { isCorrection } from "../disclosures/disclosure-category.ts"
import { DisclosureKey } from "../disclosures/key.ts"

const Titled = Schema.Struct({
  disclosure: DisclosureKey,
  title: Schema.NullOr(Schema.String),
})

// The ArchiveDb statement whose rows `correctionsIn` takes: the titles of
// `disclosures`, by primary key.
export const titlesOf = (disclosures: ReadonlyArray<DisclosureKey>) =>
  Effect.succeed({
    sql:
      "SELECT disclosure_key AS disclosure, title FROM disclosure_version " +
      "WHERE language = 'id' AND disclosure_key IN " +
      "(SELECT value FROM json_each(?))",
    params: [JSON.stringify(disclosures)],
  })

export const correctionsIn = Effect.fnUntraced(function* (
  titles: ReadonlyArray<Record<string, unknown>>
) {
  const corrections = new Set<DisclosureKey>()
  for (const { disclosure, title } of yield* decodeRows(Titled)(titles))
    if (yield* isCorrection(title)) corrections.add(disclosure)
  return corrections
})

// Those of `disclosures` that are corrections; one named twice is asked once.
export const correctionsOf = Effect.fnUntraced(function* (
  disclosures: ReadonlyArray<DisclosureKey>
) {
  const [titles = []] = yield* (yield* ArchiveDb).batch([
    yield* titlesOf([...new Set(disclosures)]),
  ])
  return yield* correctionsIn(titles)
})
