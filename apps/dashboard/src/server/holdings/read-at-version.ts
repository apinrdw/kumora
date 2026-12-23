// Of a page of disclosures a parse run plans over, those a read at a parser
// version has read: the register-report and ownership-change parse runs keep
// a read row per disclosure in HoldingsDb, `table`, with its parser version.
import { Effect, Schema } from "effect"

import { decodeRows } from "../d1.ts"
import { DisclosureKey } from "../disclosures/key.ts"
import { HoldingsDb } from "./db.ts"

export const readAtVersion = (
  table: "register_report_read" | "ownership_change_read",
  version: number | string
) =>
  Effect.fnUntraced(function* (disclosures: ReadonlyArray<DisclosureKey>) {
    const [rows = []] = yield* (yield* HoldingsDb).batch([
      {
        sql:
          `SELECT disclosure_key FROM ${table} WHERE ` +
          "disclosure_key IN (SELECT value FROM json_each(?)) " +
          "AND parser_version = ?",
        params: [JSON.stringify(disclosures), version],
      },
    ])
    const keys = yield* decodeRows(
      Schema.Struct({ disclosure_key: DisclosureKey })
    )(rows)
    return new Set(keys.map(({ disclosure_key }) => disclosure_key))
  })
