import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { holderKey } from "@/server/holdings/holder-key"

// Names that are one holder, with their key.
const ONE_HOLDER: ReadonlyArray<
  readonly [key: string, ...names: ReadonlyArray<string>]
> = [
  [
    "PERMADI RACHMAT T",
    "IR. T. PERMADI RACHMAT",
    "T PERMADI RACHMAT",
    "Rachmat, T. Permadi",
  ],
  ["ALPHA", "PT ALPHA Tbk", "ALPHA, PT", "ALPHA (PERSERO)"],
  [
    "KWONG LOW TUCK",
    "Dato' DR. Low Tuck Kwong",
    "DATO'            DR LOW TUCK KWONG",
    "DR. Dato' LOW TUCK KWONG",
    "Datuk Low Tuck Kwong",
    "LOW TUCK KWONG",
  ],
  ["EDWIN SOERYADJAYA", "Edwin Soeryadjaya*", "EDWIN SOERYADJAYA"],
  [
    "HENDARMAN",
    "Hendarman S.H.",
    "HENDARMAN SH",
    "Hendarman, S.E., M.M.",
    "Hendarman,S.H.,M.H.",
    "Hendarman S.H",
    "Prof. DR. Hendarman, M.Sc., Ph.D.",
    "Hendarman S.H.*",
    "Hendarman S.H.*)",
    "Hendarman (S.H.)",
    "Hendarman, (S.H., M.M.)",
    "Hendarman S.H./M.M.",
    "*Hendarman, S.H.;",
  ],
  ["ANASTASIA D M S TH", "ANASTASIA M.S.,M.M.,D.TH", "ANASTASIA, M.S., D.TH"],
  [
    "CHAIRUDDIN",
    "DR. CHAIRUDDIN",
    "CHAIRUDDIN, DR.",
    "CHAIRUDDIN , DR",
    "CHAIRUDDIN, DR.*",
  ],
  ["SOEWARSO", "DR. IR. H. SOEWARSO", "DR IR H SOEWARSO", "SOEWARSO"],
]

// Names that are their own holder, though another's is close.
const OWN_HOLDER: ReadonlyArray<readonly [name: string, key: string]> = [
  // TLKM's depositary receipts, not BNY Mellon's own holding.
  ["THE BANK OF NEW YORK MELLON DR", "BANK DR MELLON NEW OF THE YORK"],
  ["JOHN DR, SETIAWAN", "DR JOHN SETIAWAN"],
  ["I NYOMAN EHRICH LISTER DR", "DR EHRICH I LISTER NYOMAN"],
  // Initials, not degrees.
  ["DPK INDOCEMENT T. P", "DPK INDOCEMENT P T"],
  ["DPK INDOCEMENT T.P", "DPK INDOCEMENT P T"],
  ["S. H. WIBOWO", "S WIBOWO"],
  ["WIBOWO S. E.", "E S WIBOWO"],
  ["M.H. THAMRIN", "M THAMRIN"],
  ["(M.H.) THAMRIN", "M THAMRIN"],
  ["HENDARMAN S.H.WIBOWO", "HENDARMAN S WIBOWO"],
  // Plain words, not degrees as the key knows them.
  ["BUDI MH", "BUDI MH"],
  ["BUDI PHD", "BUDI PHD"],
  ["DR. S.E. WIBOWO", "E S WIBOWO"],
  // Another spelling is another holder.
  ["Edwin Soeryadjaja", "EDWIN SOERYADJAJA"],
  // Words that only hold a dropped one.
  ["PT KEDATON PERKASA", "KEDATON PERKASA"],
]

describe("the holder key", () => {
  for (const [key, ...names] of ONE_HOLDER)
    it.effect(`keys every spelling of ${key} alike`, () =>
      Effect.gen(function* () {
        for (const name of names)
          assert.strictEqual(yield* holderKey(name), key, name)
      })
    )

  for (const [name, key] of OWN_HOLDER)
    it.effect(`keeps ${name} its own holder`, () =>
      Effect.gen(function* () {
        assert.strictEqual(yield* holderKey(name), key)
      })
    )
})
