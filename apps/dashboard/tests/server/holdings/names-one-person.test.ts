import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { namesOnePerson } from "@/server/holdings/names-one-person"

// Names of real reports (October 2026), and a few made up.
const ONE_PERSON = [
  "Garibaldi Thohir",
  "Edwin Soeryadjaya*",
  "Ny. T. P. Rachmat L. R. Imanto",
  "Dato' DR. Low Tuck Kwong",
  "AGOES PROJOSASMITO",
  "Rudy",
  "Drg. Theresia Harsini Setiady",
  "F.B Aryanto",
  "Siti Al-Rashid",
  "Budi Contoh, S.H., M.Kn.",
  "Budi Contoh, SE",
  "CONTOH, BUDI",
  // A company whose name says so nowhere (BATA's) reads as a person's.
  "BAFIN",
]

const NOT_ONE_PERSON = [
  "",
  "-",
  "0",
  "PT Merdeka Copper Gold",
  "Alamtri Resources Tbk",
  "Indofood Agri Resources Limited*)",
  "First Pacific Company Ltd.",
  "Bafin B.V.",
  "PT Gira Sole Prima: Rustiyan Oen, Santoso Oen",
  "PT Bina Arta Charisma: F.B Aryanto",
  "Bapak Ferry Aryanto - Direktur PT MNC Vision Networks Tbk selaku pemegang saham dari Perseroan",
  "Budi Contoh – Direktur Utama",
  "Budi Contoh selaku Komisaris",
  "Masyarakat (Pemegang Saham dari PT Surya Semesta Internusa Tbk)",
  "MASYARAKAT",
  "Keluarga Jiaravanon",
  "Negara Republik Indonesia melalui BP BUMN",
  "Pemerintah Provinsi Banten",
  "Mohon merujuk pada 'Informasi Lain' bagian Pemilik Manfaat Perseroan",
  "Tidak ada",
  "Rustiyan Oen, Santoso Oen",
  "Budi Contoh dan Siti Contoh",
  "Budi Contoh & Siti Contoh",
]

describe("a reported beneficial owner's name", () => {
  for (const name of ONE_PERSON)
    it.effect(`names one person: ${name}`, () =>
      Effect.map(namesOnePerson(name), (one) => {
        assert.isTrue(one)
      })
    )
  for (const name of NOT_ONE_PERSON)
    it.effect(`names no single person: ${JSON.stringify(name)}`, () =>
      Effect.map(namesOnePerson(name), (one) => {
        assert.isFalse(one)
      })
    )
})
