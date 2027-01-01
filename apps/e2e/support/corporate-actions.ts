// Seeds corporate actions in the Test stage's ArchiveDb, in
// archive-migrations/0016_corporate_actions.sql's columns, as the parse of
// a kept Stockbit reply or an admin's resolve leaves them.
import { writeTo } from "./local-d1"

/** One stored corporate action. */
export interface SeededCorporateAction {
  readonly code: string
  readonly kind: "split" | "reverse_split" | "rights_issue" | "bonus"
  readonly exDate: string
  readonly oldShares: number
  readonly newShares: number
  /** A rights issue's alone. */
  readonly exercisePrice?: number
  /** The payout day; bonus shares' alone. */
  readonly paidOn?: string
  readonly status: "applied" | "held" | "dismissed"
  /** Set whenever it is applied. */
  readonly factor?: number
}

/** Replaces every corporate action of the codes `actions` name. */
export function seedCorporateActions(
  actions: ReadonlyArray<SeededCorporateAction>
) {
  writeTo("ArchiveDb", (db) => {
    const clear = db.prepare("DELETE FROM corporate_action WHERE code = ?")
    for (const code of new Set(actions.map((action) => action.code)))
      clear.run(code)
    const insert = db.prepare(
      "INSERT INTO corporate_action (code, kind, ex_date, old_shares, new_shares, exercise_price, paid_on, status, factor, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'e2e')"
    )
    for (const action of actions)
      insert.run(
        action.code,
        action.kind,
        action.exDate,
        action.oldShares,
        action.newShares,
        action.exercisePrice ?? null,
        action.paidOn ?? null,
        action.status,
        action.factor ?? null
      )
  })
}

/** Stockbit's correction of `code`'s corporate actions to `newShares`, as a parse of its later reply writes it. */
export function correctNewShares(code: string, newShares: number) {
  writeTo("ArchiveDb", (db) => {
    db.prepare("UPDATE corporate_action SET new_shares = ? WHERE code = ?").run(
      newShares,
      code
    )
  })
}
