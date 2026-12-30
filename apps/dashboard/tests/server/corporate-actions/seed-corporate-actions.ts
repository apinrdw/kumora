// Seeds corporate actions in a memory ArchiveDb, in
// archive-migrations/0016_corporate_actions.sql's columns, as the parse
// (apinrdw/kumora#1116) or an admin's resolve leaves them.
import type { MemoryD1 } from "../memory-d1.ts"

export interface SeededCorporateAction {
  readonly code: string
  readonly kind: "split" | "reverse_split" | "rights_issue"
  readonly exDate: string
  readonly oldShares: number
  readonly newShares: number
  readonly exercisePrice?: number
  readonly status: "applied" | "held" | "dismissed"
  readonly factor?: number
  readonly factorBasis?: "terms" | "close"
}

export const seedCorporateActions = (
  db: MemoryD1,
  actions: ReadonlyArray<SeededCorporateAction>
) => {
  // Named by the fields above; one a row leaves out, or sets to undefined,
  // is NULL: node:sqlite refuses to bind undefined on some Node versions.
  const insert = db.database.prepare(
    "INSERT INTO corporate_action (code, kind, ex_date, old_shares, new_shares, exercise_price, status, factor, factor_basis, source) VALUES (:code, :kind, :exDate, :oldShares, :newShares, :exercisePrice, :status, :factor, :factorBasis, 'seed')"
  )
  for (const action of actions)
    insert.run({
      ...action,
      exercisePrice: action.exercisePrice ?? null,
      factor: action.factor ?? null,
      factorBasis: action.factorBasis ?? null,
    })
}
