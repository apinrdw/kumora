// Whether an insider's name reads as a person's, for the Directors and
// commissioners of insider net buying: a filing can mark a company as one.
import { Effect } from "effect"

import { namesOnePerson } from "../server/holdings/names-one-person.ts"

// Words of a company's name that `namesOnePerson` lets through, as in
// SAMUEL SEKURITAS INDONESIA. They stay out of its own list: Investor Harbor
// stores its answers with each register report, so a word added there reads
// every report again and can change what is drawn.
const COMPANY =
  /(?<!\p{L})(SEKURITAS|SECURITIES|KUSTODIAN|CUSTODIAN|NOMINEES?|ASURANSI|INSURANCE|INVESTAMA|INVESTASI|INVESTMENTS?|CAPITAL|KAPITAL|VENTURES?|PARTNERS|MANAJEMEN|MANAGEMENT|ENTERPRISES?|INTERNATIONAL|INTERNASIONAL)(?!\p{L})/u

export const insiderIsPerson = Effect.fnUntraced(function* (name: string) {
  return !COMPANY.test(name.toUpperCase()) && (yield* namesOnePerson(name))
})
