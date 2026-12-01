// Whether a reported beneficial owner's name reads as one person's: the rule
// the Holder map draws a row of a register report by. Spec
// apinrdw/kumora#835, "Which rows are drawn".
import { Effect } from "effect"

// Words no person's name holds, once its punctuation is spaces: legal forms,
// then the public, a family, the state and an office or a holding held for
// someone.
const NOT_A_PERSON: ReadonlySet<string> = new Set([
  "PT",
  "TBK",
  "PERSERO",
  "CV",
  "LTD",
  "LIMITED",
  "INC",
  "CORP",
  "CORPORATION",
  "COMPANY",
  "LLC",
  "LLP",
  "PLC",
  "PTE",
  "SDN",
  "BHD",
  "GMBH",
  "BV",
  "NV",
  "HOLDING",
  "HOLDINGS",
  "TRUST",
  "FUND",
  "FOUNDATION",
  "YAYASAN",
  "KOPERASI",
  "MASYARAKAT",
  "PUBLIK",
  "KELUARGA",
  "NEGARA",
  "PEMERINTAH",
  "SELAKU",
])

// A legal form's dots, which as spaces would leave initials.
const DOTTED_FORM = /\b[BN]\.V\b/

// A pointer to another part of the report, or no name.
const POINTER =
  /\b(?:MOHON )?MERUJUK\b|\bTIDAK ADA\b|\bNIHIL\b|\bPEMEGANG SAHAM\b/

// A role joined by a dash (`Ferry Aryanto - Direktur`). A hyphen inside a
// name has no space beside it.
const DASH_JOINED = /\s[-–—]|[-–—]\s/

// Names joined by a word or a mark.
const JOINED = /[:;/&]|\sDAN\s/

// Two names of two words or more on either side of a comma. A degree after
// one is one word (`, SH`) or dotted (`, S.H., M.Kn.`).
const COMMA_JOINED = /[^\s,]+ [^,]+,\s*[^\s,.]+ [^\s,.]+/

export const namesOnePerson = (name: string) =>
  Effect.sync(() => {
    const upper = name.toUpperCase().replace(/\s+/g, " ").trim()
    const words = upper.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== "")
    return (
      /\p{L}/u.test(upper) &&
      !words.some((word) => NOT_A_PERSON.has(word)) &&
      ![DOTTED_FORM, POINTER, DASH_JOINED, JOINED, COMMA_JOINED].some(
        (pattern) => pattern.test(upper)
      )
    )
  })
