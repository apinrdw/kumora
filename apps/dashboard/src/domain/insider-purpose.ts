// The purposes, as filed, that make a buy or sell of an ownership change no
// insider trade (GLOSSARY.md): the one place their keywords are, so one a
// report spells another way is a word added here and a line in
// tests/domain/insider-purpose.test.ts. That test also holds every purpose
// filed by 26 December 2026 to its group in fixtures/insider-purposes.tsv
// beside it. After a change here, this writes the new groups there, from
// apps/dashboard, and the diff shows each purpose moved:
//   vp exec vitest run tests/domain/insider-purpose.test.ts -u
//
// Decision: insider net buying counts insider trades alone, each once, on read
// (apps/dashboard/docs/adr/0199-insider-net-buying-counts-insider-trades-alone-each-once-on-read.md)
import { Effect } from "effect"

type PurposeGroup =
  | "repo"
  | "share-lending"
  | "collateral"
  | "restructuring"
  | "pay-in-shares"
  | "share-offer"

// Each group's patterns, over a purpose in lower case with every run of
// marks and spaces as one space. The first group with a match wins, so
// buying back a repo's shares is a repo, not a buyback. A pattern of a short
// word takes it whole: `lti` isn't in "multi", nor `repo` in "reposisi".
const GROUPS: ReadonlyArray<readonly [PurposeGroup, RegExp]> = [
  [
    "repo",
    // Placed and paid out (`pencairan`) with nothing named is a repo, as is
    // one ended early; an investment paid out is a sale.
    /\bre[pv]o\b|\brepu[a-z]{0,2}chase?\b|\btop ?up\b|\btop down\b|\bsubs?titu(tion|si)\b|^ ?(penempatan dan )?pencairan ?$|\bpreterminat(e|ion)\b/,
  ],
  [
    "share-lending",
    // A loan repaid (`pembayaran pinjaman`) is a reason to sell, not a loan
    // of shares.
    /\bpinjam\b|\b(peminjaman|pinjaman|meminjamkan|pengembalian) (saham|efek)\b|\bsecurities l[ae]nding\b/,
  ],
  [
    "collateral",
    // Shares pledged another way, or handed over under the pledge. A sale to
    // repay a loan they secure is a trade, as is one that only mentions
    // collateral.
    /\bpenataan (kembali )?jaminan\b|\bcollateral agreement\b/,
  ],
  [
    "restructuring",
    // A portfolio restructured or consolidated is an investor's own trades. A
    // merger (`penggabungan usaha`) and a capital reduction (`penurunan modal`)
    // are a company's.
    /^(?!.*\bporto?folio\b).*\b(restrukturisa|restructuring|reorgani[sz]a|konsolidas?i\b)|\bkelompok (usaha|pihak terafiliasi)\b|\bantar (afiliasi|pengendali)\b|\bpenyederhanaan struktur\b|\binbreng\b|\bpenggabungan usaha\b|\bpenurunan modal\b/,
  ],
  [
    "pay-in-shares",
    /\b(mesop|msop|esop|lti|mrt|mip)\b|\bmaterial risk taker\b|\bremunerasi\b|\btantiem\b|\b45 pojk\b|\bpojk (no |nomor )?45\b|\blong term incentive\b|\binsentif (jangka panjang|berbasis kinerja)\b|\bbonus kinerja\b|\bprogram kepemilikan saham\b/,
  ],
  [
    "share-offer",
    // Shares bought back (`pembelian kembali`) with nothing named are a trade.
    /\btender\b|\bmto\b|\bpelaksanaan to\b|hmetd\b|\bhak memesan efek\b|\brights? issue\b|\bwaran\b|\bwarrants?\b|\bbuy ?back\b|\bpembelian kembali saham\b.*\bmerger\b|\bdividen (saham|dalam bentuk saham)\b|\b(share|stock) dividend\b|\bkonversi\b|\bconversion\b|\bexchangeable bonds?\b/,
  ],
]

// The group `purpose` is of; undefined for one that matches none, which is
// a trade's, as is none stated.
export const purposeGroup = (purpose: string | null) =>
  Effect.sync(() => {
    const words = (purpose ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")
    return GROUPS.find(([, pattern]) => pattern.test(words))?.[0]
  })
