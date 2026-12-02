// Whether an ultimate beneficial owner's name reads as one person's: the rule
// Investor Harbor draws a row of a register report by. Spec
// apinrdw/kumora#835, "Which rows are drawn". A name it can't be sure of is
// no one person's: its row is listed, not drawn.
import { Effect } from "effect"

// Words no person's name holds, once its punctuation is spaces: legal forms
// and other bodies, then the public, a family, the state and an office or a
// holding held for someone, then a pointer to another part of the report.
const NOT_A_PERSON: ReadonlySet<string> = new Set([
  "PT",
  "TBK",
  "PERSERO",
  "CV",
  "LTD",
  "LIMITED",
  "INC",
  "INCORPORATED",
  "CORP",
  "CORPORATION",
  "COMPANY",
  "LLC",
  "LLP",
  "PLC",
  "PTE",
  "PTY",
  "SDN",
  "BHD",
  "BERHAD",
  "GMBH",
  "BV",
  "NV",
  "SARL",
  "HOLDING",
  "HOLDINGS",
  "GROUP",
  "BANK",
  "TRUST",
  "FUND",
  "FOUNDATION",
  "STIFTUNG",
  "YAYASAN",
  "PERKUMPULAN",
  "LEMBAGA",
  "KOPERASI",
  "PENSIUN",
  "REKSADANA",
  "MASYARAKAT",
  "PUBLIK",
  "KELUARGA",
  "NEGARA",
  "PEMERINTAH",
  "SELAKU",
  "MOHON",
  "LIHAT",
  "MERUJUK",
  "MENGACU",
  "LAMPIRAN",
  "TERLAMPIR",
])

// Legal forms that could be a person's initials, so only a name's last part.
const ENDING_FORMS: ReadonlySet<string> = new Set([
  "SA",
  "SPA",
  "AG",
  "LP",
  "KG",
  "CO",
])

// Bodies named in two words, pointers, and no name.
const PHRASES =
  /^P\. T\. |\bREKSA DANA\b|\bTIDAK ADA\b|\bNIHIL\b|\bPEMEGANG SAHAM\b/

// A role joined by a dash (`Ferry Aryanto - Direktur`). A hyphen inside a
// name has no space beside it.
const DASH_JOINED = /\s[-–—]|[-–—]\s/

// Names joined by a word or a mark.
const JOINED = /[:;/&+|]|\s(?:DAN|ATAU|SERTA|AND|OR)\s/

// Names numbered: a number before one, or several. One after a name marks a
// footnote.
const NUMBERED = /^\W*\d+\s*[.)]|\d+\s*[.)].*\d+\s*[.)]/

// Degrees and titles that follow a name, undotted; `S.Psi.` and `Ph.D` are
// told by their dots.
const TITLES: ReadonlySet<string> = new Set([
  "AK",
  "BA",
  "BBA",
  "BSC",
  "CA",
  "CFA",
  "CFP",
  "CPA",
  "DR",
  "DRA",
  "DRS",
  "H",
  "HJ",
  "IR",
  "JR",
  "MA",
  "MBA",
  "ME",
  "MH",
  "MKN",
  "MM",
  "MPD",
  "MSC",
  "MSI",
  "PHD",
  "PROF",
  "SAG",
  "SE",
  "SH",
  "SKED",
  "SKOM",
  "SP",
  "SPD",
  "SPSI",
  "SR",
  "ST",
])
const DOTTED_TITLE = /^\p{L}{1,4}(?:\.\p{L}{1,4})+\.?$/u

// `part` of a name without the marks and brackets around it.
const bare = (part: string) =>
  Effect.sync(() => part.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.]+$/gu, ""))

// Whether all that follows a comma, to the next or the end, is titles.
const isTitles = Effect.fnUntraced(function* (after: string) {
  const parts = yield* Effect.forEach(after.split(" "), bare)
  return parts.every(
    (part) =>
      part === "" ||
      DOTTED_TITLE.test(part) ||
      TITLES.has(part.replace(/\.$/, ""))
  )
})

// Whether `parts` hold a legal form or another word no person's name does. A
// form's dots (`P.T.`, `N.V`) are no initials'.
const namesABody = Effect.fnUntraced(function* (parts: ReadonlyArray<string>) {
  const forms = (yield* Effect.forEach(parts, bare)).map((part) =>
    part.replaceAll(".", "")
  )
  return (
    forms.some((form) => NOT_A_PERSON.has(form)) ||
    (forms.length > 1 && ENDING_FORMS.has(forms.at(-1) ?? "")) ||
    parts
      .flatMap((part) => part.split(/[^\p{L}\p{N}]+/u))
      .some((word) => NOT_A_PERSON.has(word))
  )
})

// Decision: a register report's row is drawn only when its name reads as one person's
// (apps/dashboard/docs/adr/0160-a-register-reports-row-is-drawn-only-when-its-name-reads-as-one-persons.md)
export const namesOnePerson = Effect.fnUntraced(function* (name: string) {
  const upper = name.toUpperCase().replace(/\s+/g, " ").trim()
  if (!/\p{L}/u.test(upper) || (yield* namesABody(upper.split(" "))))
    return false
  for (const after of upper.split(",").slice(1))
    if (!(yield* isTitles(after.trim()))) return false
  return ![PHRASES, DASH_JOINED, JOINED, NUMBERED].some((pattern) =>
    pattern.test(upper)
  )
})
