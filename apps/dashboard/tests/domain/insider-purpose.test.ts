// Which purposes make a buy or sell no insider trade: most as filed on
// Production by 26 December 2026, some shortened, and a few not filed by then,
// a word or a language away from one that was.
import { assert, describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"

import { purposeGroup } from "@/domain/insider-purpose"

import filed from "./fixtures/insider-purposes.tsv?raw"

// Every distinct purpose stated on a buy or sell filed on Production by 26
// December 2026, as filed, after its group and a tab. Those alike but for case
// and marks are one line, as the most filed spells it.
const FILED = "./fixtures/insider-purposes.tsv"

describe("a purpose's group", () => {
  it.effect.each([
    ["PENCAIRAN REPO", "repo"],
    ["PENEMPATAN REPO", "repo"],
    ["Transaksi Repo Saham", "repo"],
    ["Pembelian kembali saham REPO", "repo"],
    ["Repurchase Agreement - REPO", "repo"],
    ["Repuchase Agreement", "repo"],
    ["Reputchase Agreement", "repo"],
    ["Pembelian Kembali Saham Repurchas Agreement", "repo"],
    ["Penempatan Saham Revo", "repo"],
    ["Reverse REPO", "repo"],
    ["TOP UP", "repo"],
    ["Penempatan, Top Up, dan Pencairan", "repo"],
    ["TOP DOWN", "repo"],
    ["Substitution", "repo"],
    ["subtitution", "repo"],
    ["PENCAIRAN", "repo"],
    ["Penempatan dan Pencairan", "repo"],
    ["PRETERMINATE", "repo"],
    ["Substitusi", "repo"],
    ["Pinjam Saham", "share-lending"],
    ["Peminjaman Saham", "share-lending"],
    ["Meminjamkan Saham", "share-lending"],
    ["Pengembalian Pinjaman Saham", "share-lending"],
    ["Pengembalian Saham", "share-lending"],
    ["Peminjaman Efek", "share-lending"],
    [
      "Securities Landing, dimana transaksi tidak mengakibatkan perubahan kepemilikan manfaat atas saham yang dialihkan",
      "share-lending",
    ],
    ["Untuk tujuan penataan kembali jaminan saham", "collateral"],
    ["Untuk tujuan penataan kembali jaminan saham.", "collateral"],
    ["Collateral Agreement", "collateral"],
    ["Restrukturisasi kepemilikan saham dalam kelompok usaha", "restructuring"],
    ["Restrukturisasi", "restructuring"],
    ["Restrukturisai Permodalan", "restructuring"],
    ["Internal restructuring", "restructuring"],
    [
      "Restrukturisasi Internal (pengalihan antar afiliasi dalam satu group)",
      "restructuring",
    ],
    ["Penyederhanaan struktur kepemilikan saham", "restructuring"],
    ["Reorganisasi internal yang dilakukan oleh Grup", "restructuring"],
    [
      "Konsolidasi internal saham ke PT Bakrie Kalila Investment",
      "restructuring",
    ],
    ["Konsolidasi Perusahaan", "restructuring"],
    ["Konsolidai Perusahaan", "restructuring"],
    ["Konsolidasi kepemilikan mayoritas", "restructuring"],
    [
      "Penyesuaian portofolio antar pengendali dengan mempertahankan pengendalian",
      "restructuring",
    ],
    [
      "Mempertahankan posisi kepemilikan saham dalam kelompok pihak terafiliasi",
      "restructuring",
    ],
    ["Penyelesaian Penurunan Modal", "restructuring"],
    [
      "Penyesuaian kepemilikan saham sebagai portofolio investasi sehubungan dengan diselenggarakannya Penggabungan Usaha",
      "restructuring",
    ],
    ["Program MESOP", "pay-in-shares"],
    ["Menerima saham dalam rangka MSOP", "pay-in-shares"],
    ["Program LTI dan Investasi", "pay-in-shares"],
    ["Material Risk Taker Program", "pay-in-shares"],
    [
      "Pembelian Saham untuk program Deferred Share Material Risk Taker (MRT)",
      "pay-in-shares",
    ],
    ["Memperoleh remunerasi dalam bentuk saham Perseroan", "pay-in-shares"],
    ["Pelaksanaan Tantiem yang Ditangguhkan Tahun Buku 2023", "pay-in-shares"],
    ["Pemenuhan POJK No.45/POJK.03/2015", "pay-in-shares"],
    ["Pemenuhan POJK 45/POJK.03/2015", "pay-in-shares"],
    [
      "Dalam rangka memenuhi Peraturan Otoritas Jasa Keuangan No. 45/POJK.03/2015 tanggal 23 Desember 2015",
      "pay-in-shares",
    ],
    ["Long Term Incentive Program", "pay-in-shares"],
    ["Investasi- bagian dari program MIP", "pay-in-shares"],
    [
      "Program Kepemilikan Saham oleh Manajemen dan Karyawan (atau dikenal dengan Program Saham Jangka Panjang)",
      "pay-in-shares",
    ],
    [
      "Bonus kinerja pegawai tahun 2024 yang diberikan dalam bentuk saham",
      "pay-in-shares",
    ],
    ["Transaksi Tender Offer", "share-offer"],
    ["Pelaksanaan Penawaran Tender Wajib", "share-offer"],
    ["Hasil MTO", "share-offer"],
    ["Pelaksanaan TO", "share-offer"],
    ["exercise atas HMETD", "share-offer"],
    ["Pembelian Saham Tambahan PMHMETD I", "share-offer"],
    ["Exercise Waran Seri I", "share-offer"],
    ["Buyback", "share-offer"],
    ["BUY BACK PROGRAM", "share-offer"],
    [
      "Pembelian kembali saham sehubungan dengan Merger Perseroan.",
      "share-offer",
    ],
    ["Pembagian dividen saham kepada pemegang saham", "share-offer"],
    ["Dividen dalam bentuk saham", "share-offer"],
    ["Konversi Efek", "share-offer"],
    ["Rights Issue", "share-offer"],
    ["Hak Memesan Efek Terlebih Dahulu", "share-offer"],
    ["Warrant", "share-offer"],
    ["Share Dividend", "share-offer"],
    ["Stock dividend", "share-offer"],
    [
      "Exercise of exchangeable bonds issued by West Bridge Developments Limited",
      "share-offer",
    ],
  ] as const)("%s is %s", ([purpose, group]) =>
    Effect.gen(function* () {
      assert.strictEqual(yield* purposeGroup(purpose), group)
    })
  )

  it.effect.each([
    "Investasi",
    "Strategi investasi",
    "Strategi Investasi (Restrukturisasi Portfolio)",
    "Portfolio restructuring",
    "Restructuring of the investment portfolio",
    "Reorganisasi portofolio",
    "Konsolidasi portofolio",
    "Penyelesaian Hutang kepada Pihak Ketiga yang tidak terafiliasi dengan Perseroan.",
    "Investasi lainnya",
    "Trading",
    "Penjualan saham",
    "Divestasi",
    "Pencairan Investasi",
    "Pemenuhan ketentuan free float",
    "Pengambilalihan Perusahaan Terbuka",
    "Kebutuhan Kas",
    "Pembayaran Pinjaman",
    "UBS bought shares to hedge client derivatives trading activities and collateral recall from triparty",
    "Pembelian Kembali Saham WIFI",
    "investment of WINS dividend",
    "Investment of Dividend",
    "Penyelesaian atas surat pengakuan hutang dividen",
    "Realisasi keuntungan menjaga jumlah lembar saham tetap 750.000 setelah saham bonus tanggal 26 Juni 2025",
    "Kelebihan transaksi negosiasi tanggal 10 September 2026",
    "memenuhi ketentuan pasal 5 POJK NO 23 Tahun 2023",
    // Short words count as whole words only.
    "Menambah porsi multi aset",
    "Reposisi portofolio",
    "Penjualan Porto",
    ".",
    "",
    null,
  ])("%s is a trade", (purpose) =>
    Effect.gen(function* () {
      assert.isUndefined(yield* purposeGroup(purpose))
    })
  )

  // A change of keyword that moves a purpose fails here, with its line under
  // the old group and the new; `-u` writes the new groups to the file.
  it.effect("each purpose filed is in the group the list gives it", () =>
    Effect.gen(function* () {
      const purposes = filed
        .trimEnd()
        .split("\n")
        .map((line) => line.slice(line.indexOf("\t") + 1))
      const lines = yield* Effect.forEach(purposes, (purpose) =>
        Effect.map(
          purposeGroup(purpose),
          (group) => `${group ?? "trade"}\t${purpose}\n`
        )
      )
      yield* Effect.promise(() =>
        expect(lines.sort().join("")).toMatchFileSnapshot(FILED)
      )
    })
  )
})
