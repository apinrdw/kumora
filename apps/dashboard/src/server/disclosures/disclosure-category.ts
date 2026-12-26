// The Disclosure category (GLOSSARY.md) of a disclosure, from its Indonesian
// version's title: the dashboard's own fixed list, which the owner approved
// from what IDX publishes (docs/research/idx-disclosure-categories, ticket
// apinrdw/kumora#1100). IDX's form id marks the issuer's kind of security, not
// the disclosure's, so no rule reads it.
//
// Decision: a disclosure category is decided from its listing alone
// (apps/dashboard/docs/adr/0194-a-disclosure-category-is-decided-from-its-listing-alone.md)
import { Effect, Schema } from "effect"

// The rules' version. Raise it with any change to RULES or STRIP: disclosure
// runs then decide every stored disclosure again, a batch a run.
export const CATEGORY_RULES = 1

// Each category with the patterns any of which puts a title in it, over the
// title lowercased with its correction markers stripped and its spaces
// collapsed. The first category a pattern of which matches wins.
const RULES = [
  ["register-report", [/laporan bulanan registrasi pemegang efek/]],
  [
    "ownership-change",
    [
      /perubahan kepemilikan saham/,
      /^laporan kepemilikan saham/,
      /laporan kepemilikan .*saham/,
      /keterbukaan informasi pemegang saham tertentu/,
    ],
  ],
  [
    "shareholder-structure",
    [
      /pemegang saham di atas 1/,
      /kepemilikan saham terkonsentrasi/,
      /pemegang saham di atas 5/,
      /struktur pemegang saham/,
      /konfirmasi emiten grup/,
      /pengendali/,
      /free float/,
    ],
  ],
  ["notice-proof", [/bukti iklan/, /bukti pengumuman/, /iklan /]],
  ["financial-statement", [/laporan keuangan/]],
  ["annual-report", [/laporan tahunan/, /keberlanjutan/, /\besg\b/]],
  [
    "shareholder-meeting",
    [/\brups\b/, /rapat umum/, /\brupo\b/, /\brups[a-z]*\b/],
  ],
  ["public-expose", [/public expose/, /paparan publik/]],
  ["structured-warrant", [/structured warrant/, /waran terstruktur/]],
  [
    "fund-report",
    [
      /nilai aktiva bersih/,
      /unit penyertaan/,
      /\betf\b/,
      /liquidity provider/,
      /reksa dana/,
      /\bdire\b/,
      /\bdinfra\b/,
      /\beba\b/,
    ],
  ],
  [
    "bond-sukuk",
    [
      /obligasi/,
      /sukuk/,
      /kupon/,
      /pemeringkatan/,
      /ijarah/,
      /surat berharga negara/,
      /pelunasan/,
      /\bmtn\b/,
      /bagi hasil/,
      /jatuh tempo/,
    ],
  ],
  [
    "corporate-action",
    [
      /dividen/,
      /hmetd/,
      /penambahan modal/,
      /buy ?back/,
      /pembelian kembali/,
      /pemecahan/,
      /stock split/,
      /penggabungan nilai/,
      /reverse/,
      /\bwaran\b/,
      /right issue/,
      /saham bonus/,
      /esop/,
      /msop/,
      /konversi/,
      /pengalihan kembali saham/,
    ],
  ],
  [
    "offering-and-listing",
    [
      /penawaran umum/,
      /prospektus/,
      /penggunaan dana/,
      /pencatatan saham/,
      /pencatatan efek/,
      /pencatatan perdana/,
      /pencatatan tambahan/,
      /\bipo\b/,
    ],
  ],
  [
    "exchange-notice",
    [
      /evaluasi indeks/,
      /konstituen indeks/,
      /pindah papan/,
      /klasifikasi industri/,
      /pra-pembukaan/,
      /dematerialisasi/,
      /efek beredar/,
      /pengumuman bursa/,
      /pemantauan khusus/,
      /suspensi/,
      /penghentian sementara/,
      /delisting/,
      /penghapusan pencatatan/,
      /unusual market activity/,
      /\buma\b/,
      /saham hilang/,
      /pencabutan/,
      /papan pemantauan/,
      /notasi khusus/,
      /sanksi/,
      /peringatan/,
    ],
  ],
  [
    "exchange-inquiry",
    [
      /penjelasan atas/,
      /permintaan penjelasan/,
      /pemberitaan media/,
      /volatilitas/,
    ],
  ],
  [
    "management-change",
    [
      /biro administrasi efek/,
      /penggantian akuntan/,
      /kemampuan dan kepatutan/,
      /remunerasi/,
      /pengurus/,
      /direksi/,
      /komisaris/,
      /corporate secretary/,
      /sekretaris perusahaan/,
      /komite/,
      /internal audit/,
      /audit internal/,
      /akuntan publik/,
      /pengunduran diri/,
      /penunjukan/,
      /pengangkatan/,
    ],
  ],
  [
    "material-transaction",
    [
      /pembelian atau penjualan/,
      /restrukturisasi/,
      /pendirian/,
      /entitas anak/,
      /anak usaha/,
      /segmen usaha/,
      /penawaran tender/,
      /kewajiban keuangan/,
      /gadai/,
      /jual beli saham/,
      /patungan/,
      /call option/,
      /modal ditempatkan/,
      /produk baru/,
      /consent solicitation/,
      /transaksi/,
      /fakta material/,
      /informasi material/,
      /kontrak/,
      /akuisisi/,
      /divestasi/,
      /penggabungan usaha/,
      /merger/,
      /pinjaman/,
      /jaminan/,
      /perjanjian/,
      /anak perusahaan/,
      /perusahaan anak/,
      /investasi/,
      /kegiatan usaha/,
      /pailit/,
      /pkpu/,
      /perkara/,
      /gugatan/,
    ],
  ],
  [
    "periodic-report",
    [
      /valuta asing/,
      /valas/,
      /realisasi bulanan/,
      /operational update/,
      /laporan bulanan/,
      /laporan triwulan/,
      /laporan semester/,
      /aktivitas eksplorasi/,
      /laporan produksi/,
    ],
  ],
  [
    "company-info-and-press",
    [
      /perubahan nama/,
      /press rel/,
      /news release/,
      /pemaparan kinerja/,
      /earnings call/,
      /slide presentasi/,
      /materi pada acara/,
      /informasi perusahaan/,
      /informasi kepada pemegang saham/,
      /duka cita/,
      /csr/,
      /beneficial owner/,
      /alamat/,
      /nama perusahaan/,
      /anggaran dasar/,
      /logo/,
      /siaran pers/,
      /keterbukaan informasi/,
    ],
  ],
] as const satisfies ReadonlyArray<readonly [string, ReadonlyArray<RegExp>]>

export const DisclosureCategory = Schema.Literals([
  ...RULES.map(([category]) => category),
  "uncategorized",
])
export type DisclosureCategory = typeof DisclosureCategory.Type

// A category the disclosure index stores: one of the current rules', or,
// stored under older rules that no longer have it, a retired one, read by
// its stored name until runs decide its disclosures again.
export const StoredCategory = Schema.Union([
  DisclosureCategory,
  Schema.String.pipe(Schema.brand("RetiredCategory")),
])
export type StoredCategory = typeof StoredCategory.Type

// The count key of the disclosures Not categorized yet (GLOSSARY.md), whose
// Indonesian version's category is still null: no category, counted apart
// from Uncategorized (archive-migrations/0032_not_categorized_yet_count.sql).
export const NOT_CATEGORIZED_YET = "not-categorized-yet"

// What a disclosure is counted and listed under: a stored category, a
// retired one among them, or Not categorized yet. The literal comes first: a
// stored category takes any other string as a retired one.
export const CountedCategory = Schema.Union([
  Schema.Literal(NOT_CATEGORIZED_YET),
  StoredCategory,
])
export type CountedCategory = typeof CountedCategory.Type

// The titles in other categories that a parsed category's parse run reads
// too, keeping one only when its file proves it is the category's, as SQL
// LIKE patterns (ASCII case ignored): a disclosure keeps the category its
// title gives. A register report's are a registration's, as `Laporan Bulanan
// Registrasi Pemilik Efek periode September 2026`, and the other use of its
// IDX form, `Perubahan Struktur Pemegang Saham` (the research's "Register
// reports' possible titles"). They read no rules version: a parse run reads
// them as they stand.
export const POSSIBLE_TITLES = {
  "register-report": [
    "%registrasi%",
    "%lbre%",
    "perubahan struktur pemegang saham%",
  ],
} as const satisfies Partial<Record<DisclosureCategory, ReadonlyArray<string>>>

// What marks a correction: IDX's `(KOREKSI)` after the title, and a
// company's own `Ralat`, `Revisi` or `Koreksi atas` before it.
const CORRECTION = String.raw`\((koreksi|revisi|ralat)\)|\b(koreksi|ralat|revisi) ?(atas|:)?`

// The markers stripped before the rules read a title, so a correction is
// categorized as what it corrects: a correction's, and IDX's `(Publish)`,
// which marks none.
const STRIP = new RegExp(String.raw`\(publish\)|${CORRECTION}`, "gi")

const CORRECTS = new RegExp(CORRECTION, "i")

// Whether a disclosure whose Indonesian version is titled `title` is a
// correction; not when its title couldn't be read.
export const isCorrection = (title: string | null) =>
  Effect.sync(() => title !== null && CORRECTS.test(title))

// The category of a disclosure whose Indonesian version is titled `title`;
// Uncategorized when no rule fits, or its title couldn't be read.
export const categoryOf = (title: string | null) =>
  Effect.sync((): DisclosureCategory => {
    const plain = (title ?? "")
      .replace(STRIP, " ")
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .join(" ")
    const rule = RULES.find(([, patterns]) =>
      patterns.some((pattern) => pattern.test(plain))
    )
    return rule?.[0] ?? "uncategorized"
  })
