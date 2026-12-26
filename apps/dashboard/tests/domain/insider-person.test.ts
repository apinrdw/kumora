// Whether a name filed as a director or commissioner reads as a person's.
// Every name is one Production held on 26 Dec 2026, but "Satia Negara" and
// "BANK NEGARA", made up for a surname right after one word.
import { assert, it } from "@effect/vitest"
import { Effect } from "effect"

import { insiderIsPerson } from "@/domain/insider-person"

const PEOPLE = [
  "Garibaldi Thohir",
  "B.Rudijanto Tanoesoedibjo",
  "Welly Muliawan,Lie",
  "Hoo, Anton Siswanto",
  "drg. Nailufar, MARS",
  "TOMSI TOHIR, DRS, MSI",
  "Tan Ho Hien/Subur (Subur Tan)",
  "Noel Aelyo Laras Kusuma Negara",
  "Sonny Satia Negara",
  "Satia Negara",
  "TIMOTHY UTAMA",
  "ANDI JAYA",
  "KI SYAHGOLANG PERMATA",
  "INDAH PERMATASARI SAUGI",
  "RAYMOND",
]

// Many are filed without their PT.
const COMPANIES = [
  "BANK NEGARA",
  "SAMUEL SEKURITAS INDONESIA",
  "SAMUEL TUMBUH BERSAMA",
  "SAMUEL INTERNATIONAL",
  "SENTRA INVESTA MAKSIMA",
  "SENTRA AMANAH VENTURA",
  "SENTOSA BERSAMA MITRA",
  "MITRA AGRO DHARMA UNGGUL",
  "TRIPLE BERKAH BERSAMA",
  "GOLDMAN INVESTINDO SEDAYA",
  "GRAHA INTI GUNA PERSADA",
  "INTI GLOBAL RESOURCES INDONESIA",
  "MULTI INTI USAHA",
  "PERMATA HEALTH NUSANTARA",
  "PERKASA MAKMUR AMARA",
  "HARIMAS TUNGGAL PERKASA",
  "PROVIDENT INDONESIA",
  "SUKSES SEJATI SEJAHTERA",
  "MANUNGGAL PRIME DEVELOPMENT",
  "SOUTHERN CROSS TEXTILEINDUSTRY",
  "CITRA BORNEO INDAH",
  "PUTRA BORNEO AGRO LESTARI",
  "CARAKA REKSA OPTIMA",
  "SENSASI ISTANA WARNA",
  "ARTHAKENCANA RAYATAMA",
  "REJO MULYA REJEKI",
  "MULIA JAYA PALMA",
  "CITIBANK N.A.",
  "ALSOK CO., LTD.",
  "PT ESTIKA TATA TIARA TBK",
  "NULL",
  "Terlampir",
]

it.effect.each(PEOPLE)("%s is a person", (name) =>
  Effect.gen(function* () {
    assert.isTrue(yield* insiderIsPerson(name))
  })
)

it.effect.each(COMPANIES)("%s is not a person", (name) =>
  Effect.gen(function* () {
    assert.isFalse(yield* insiderIsPerson(name))
  })
)
