// Seeds corporate actions in a memory ArchiveDb, in
// archive-migrations/0015_corporate_actions.sql's columns, as the parse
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
}

export const seedCorporateActions = (
  db: MemoryD1,
  actions: ReadonlyArray<SeededCorporateAction>
) => {
  const insert = db.database.prepare(
    "INSERT INTO corporate_action (code, kind, ex_date, old_shares, new_shares, exercise_price, status, factor, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'seed')"
  )
  for (const action of actions)
    insert.run(
      action.code,
      action.kind,
      action.exDate,
      action.oldShares,
      action.newShares,
      action.exercisePrice ?? null,
      action.status,
      action.factor ?? null
    )
}
