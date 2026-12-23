// The holder key: the name a holder is matched by across periods, shared by
// the above-1% (above-1.ts) and above-5% (above-5.ts) parsers, so a holder
// of either report keys the same way. Spec apinrdw/kumora#479, "Holder key",
// and #673, "Storage".
import { Effect } from "effect"

// Words the holder key drops wherever they are, once punctuation is spaces:
// legal forms, then honorifics. `DR` isn't one (`holderKey`).
const DROPPED_WORDS: ReadonlySet<string> = new Set([
  "PT",
  "TBK",
  "TB",
  "PERSERO",
  "IR",
  "DRS",
  "DRA",
  "H",
  "HJ",
  "HJH",
  "PROF",
  "SE",
  "SH",
  "ST",
  "MM",
  "MBA",
  "MSC",
  "SKOM",
  "SPD",
  "ME",
  "MSI",
  "SKED",
  "DATO",
  "DATUK",
])

// Degrees the holder key drops where a name spells one with dots, its last
// dot or not, whatever other punctuation is beside it (`S.H.*`, `(S.H.)`): as
// words they would leave initials. Spec apinrdw/kumora#835,
// "Holder key".
const DOTTED_DEGREES: ReadonlySet<string> = new Set([
  "S.H",
  "S.E",
  "M.M",
  "M.H",
  "M.SC",
  "PH.D",
])

// A name's words as `holderKey` sorts them, in the name's order.
export const nameWords = (name: string) =>
  Effect.sync(() => {
    const words: Array<string> = []
    const untitled = name.toUpperCase().replace(/,[\s(]*DR[^\p{L}\p{N}]*$/u, "")
    for (const part of untitled.split(/[\s,;:'"()\-/&*]+/)) {
      if (words.length > 0 && DOTTED_DEGREES.has(part.replace(/\.$/, "")))
        continue
      for (const word of part.split(".")) {
        if (word === "" || DROPPED_WORDS.has(word)) continue
        if (word === "DR" && words.length === 0) continue
        words.push(word)
      }
    }
    return words as ReadonlyArray<string>
  })

// The name a ≥1% holder is matched by, from one month to the next and
// across a month's rows, and an above-5% holder from one trading day to the
// next (above-5.ts): INVESTOR_NAME uppercased, its DOTTED_DEGREES dropped,
// each of .,;:'"()-/&* a space, DROPPED_WORDS and a leading `DR` dropped,
// and the words sorted. `IR. T. PERMADI RACHMAT` and `T PERMADI RACHMAT` are
// both `PERMADI RACHMAT T`. A `DR` after a comma at the end is a title too:
// GGRP's `CHAIRUDDIN, DR.` was `DR. CHAIRUDDIN` until Jun 2026.
// A degree follows a name, so one before any of its words is initials
// (`M.H. THAMRIN`). Any other `DR` is kept: it marks TLKM's
// depositary-receipt account at BNY Mellon, `THE BANK OF NEW YORK MELLON DR`,
// and dropping it merges that with BNY Mellon's own holding in the same
// month (apinrdw/kumora#478).
// Every parser stores it, so a change here bumps ABOVE_1_PARSER_VERSION,
// ABOVE_5_PARSER_VERSION, REGISTER_REPORT_PARSER_VERSION
// (../register-reports/store.ts) and the ownership-change parser's prompt
// version (../ownership-changes/xai.ts).
//
// Decision: Investor Harbor matches holders across stocks and reports by
// holder key (apps/dashboard/docs/adr/0143-investor-harbor-matches-holders-across-stocks-and-reports-by-holder-key.md)
export const holderKey = (name: string) =>
  Effect.map(nameWords(name), (words) => [...words].sort().join(" "))
