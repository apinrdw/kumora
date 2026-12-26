// Whether an insider's name reads as a person's, for the Directors and
// commissioners of insider net buying: a filing can mark a company as one.
import { Effect } from "effect"

import { namesOnePerson } from "../server/holdings/names-one-person.ts"

// Words of a company's name, most of them filed without its PT, that
// `namesOnePerson` lets through, as in SAMUEL SEKURITAS INDONESIA. None is a
// word of a person's name among the ~1,300 filed as a director's or
// commissioner's by 26 December 2026, which JAYA and UTAMA are. They stay out
// of its own list: Investor Harbor stores its answers with each register
// report, so a word added there reads every report again and can change what
// is drawn.
const COMPANY =
  /(?<!\p{L})(SEKURITAS|SECURITIES|KUSTODIAN|CUSTODIAN|NOMINEES?|CITIBANK|ASURANSI|INSURANCE|INVESTA|INVESTAMA|INVESTASI|INVESTINDO|INVESTMENTS?|CAPITAL|KAPITAL|VENTURES?|VENTURA|PARTNERS|MANAJEMEN|MANAGEMENT|ENTERPRISES?|DEVELOPMENTS?|RESOURCES?|TEXTILE\p{L}*|INTERNATIONAL|INTERNASIONAL|GLOBAL|INDONESIA|NUSANTARA|BORNEO|AGRO|PALMA|USAHA|MITRA|BERSAMA|PERSADA|PERKASA|SEJAHTERA|MAKMUR|UNGGUL|OPTIMA|REJEKI|RAYATAMA|ISTANA|NULL)(?!\p{L})/u

// `namesOnePerson` also asks that a name is one person's alone, and that it
// isn't the state's. A holder's name here is one holder's: a comma or slash
// sets off a family name or an alias, and a last NEGARA is a surname, as in
// Sonny Satia Negara.
const plain = (name: string) =>
  Effect.succeed(
    name
      .toUpperCase()
      .replace(/[,/()]/g, " ")
      .trim()
      .replace(/(?<=\p{L}\s.*)\sNEGARA$/u, "")
  )

export const insiderIsPerson = Effect.fnUntraced(function* (name: string) {
  const upper = yield* plain(name)
  return !COMPANY.test(upper) && (yield* namesOnePerson(upper))
})
