// Which purposes make a buy or sell no insider trade, over purposes filed on
// Production by 26 December 2026, spelled as filed.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { purposeGroup } from "@/domain/insider-purpose"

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
    // Not filed by then, but a word or language away from one that was.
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
    ["Transaksi Tender Offer", "corporate-action"],
    ["Pelaksanaan Penawaran Tender Wajib", "corporate-action"],
    ["Hasil MTO", "corporate-action"],
    ["Pelaksanaan TO", "corporate-action"],
    ["exercise atas HMETD", "corporate-action"],
    ["Pembelian Saham Tambahan PMHMETD I", "corporate-action"],
    ["Exercise Waran Seri I", "corporate-action"],
    ["Buyback", "corporate-action"],
    ["BUY BACK PROGRAM", "corporate-action"],
    ["Pembagian dividen saham kepada pemegang saham", "corporate-action"],
    ["Dividen dalam bentuk saham", "corporate-action"],
    ["Konversi Efek", "corporate-action"],
    ["Rights Issue", "corporate-action"],
    ["Hak Memesan Efek Terlebih Dahulu", "corporate-action"],
    ["Warrant", "corporate-action"],
    ["Share Dividend", "corporate-action"],
    ["Stock dividend", "corporate-action"],
    [
      "Exercise of exchangeable bonds issued by West Bridge Developments Limited",
      "corporate-action",
    ],
  ] as const)("%s is %s", ([purpose, group]) =>
    Effect.gen(function* () {
      assert.strictEqual(yield* purposeGroup(purpose), group)
    })
  )

  it.effect.each([
    "Investasi",
    "Strategi investasi",
    "Investasi lainnya",
    "Trading",
    "Penjualan saham",
    "Divestasi",
    "Pencairan Investasi",
    "Pemenuhan ketentuan free float",
    "Pengambilalihan Perusahaan Terbuka",
    "Kebutuhan Kas",
    "Pembayaran Pinjaman",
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
})
