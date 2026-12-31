// Every string the landing page and the not-found page show, in English and
// Indonesian. The Indonesian is a draft for the owner's review.
export type Lang = "en" | "id"

/** Each language's landing page. */
export const HOME = { en: "/", id: "/id" } as const satisfies Record<
  Lang,
  string
>

export const COPY = {
  en: {
    title: "KUMORA AI: see who is buying",
    description:
      "Which brokers bought and sold each IDX stock, day by day, foreign or domestic. Join the waitlist.",
    switchTo: "Bahasa Indonesia",
    switchLabel: "Baca dalam Bahasa Indonesia",
    hook: "See who is buying. Line by line.",
    lede: "KUMORA shows which brokers bought and sold each stock on the Indonesia Stock Exchange, day by day, and whether the money was foreign or domestic. Follow the money that moves the price.",
    emailLabel: "Email",
    emailPlaceholder: "you@example.com",
    join: "Take a queue number",
    joining: "Printing your number…",
    privacy:
      "We use your email only to let you in when your number comes up. No newsletter.",
    errorInvalid: "That email doesn't look right. Check it and try again.",
    errorServer:
      "The queue machine didn't answer. Your email wasn't saved. Try again in a moment.",
    ticketTitle: "Your queue number",
    ticketJoined: "You're in the queue. We'll email you when it's your turn.",
    ticketAlready: "This email is already in the queue. Here is its number.",
    ticketTaken: "Taken",
    formCode: "Form KM-01 · Waitlist slip",
    ledgerTitle: "BBRI · 10 Nov 2026",
    recorded: "Recorded",
    colTime: "Time",
    colPrice: "Price",
    colLots: "Lots",
    colBuyer: "Buyer",
    colSeller: "Seller",
    bigTrade: "Big trade",
    ledgerCaption:
      "Every BBRI trade of 10 November 2026 from 09:01:48 to 09:02:00 WIB, replayed from KUMORA's recorded day. [F] foreign, [D] domestic.",
    ledgerSummary:
      "318 BBRI trades in 12 seconds. Broker AK, foreign, bought in two lots worth more than Rp1 billion each.",
    printHead: "Printing",
    saldoHeading: "In twelve seconds, one foreign broker took 22,328 lots.",
    saldoBody:
      "Add up each broker's buys and sells on the same twelve seconds and the book balances like a passbook. AK, a foreign broker, bought most of what domestic brokers sold.",
    saldoCaption:
      "Net lots of BBRI per broker, 09:01:48 to 09:02:00 WIB, 10 November 2026. Recorded day.",
    colBroker: "Broker",
    colNet: "Net lots",
    colValue: "Net value",
    netBuyer: "Net buyer",
    netSeller: "Net seller",
    indexHeading: "What else is in the book",
    indexBody:
      "Your access opens the whole terminal. Here are three parts of it.",
    index: [
      {
        name: "Market Ocean",
        body: "One screen for the market: a live map of every stock, the Sonar reading every order book for walls and its heavy side, and charts of each minute's footprint with sweeps drawn over the book. On recorded days, sweeps show the brokers behind them.",
      },
      {
        name: "Sweep alerts",
        body: "A sound when a sweep is among the top 1% of that stock's day, and a mark on its row for the stocks on your watchlist.",
      },
      {
        name: "Holdings",
        body: "Who holds a stock, from IDX and KSEI reports: major holders, foreign and local, and how it changed.",
      },
    ],
    closeHeading: "Your number, please.",
    closeBody:
      "Access opens in queue order. Take a number now and keep your place.",
    disclaimer:
      "KUMORA shows what happened on the exchange. It is not investment advice and does not tell anyone to buy or sell.",
    dataNote:
      "Trades above are from KUMORA's own recording of the IDX tape, shown as recorded.",
    notFound: "The requested page could not be found.",
    goHome: "Go to the home page",
  },
  id: {
    title: "KUMORA AI: lihat siapa yang membeli",
    description:
      "Broker mana yang membeli dan menjual setiap saham di BEI, hari demi hari, asing atau domestik. Ambil nomor antrean.",
    switchTo: "English",
    switchLabel: "Read in English",
    hook: "Lihat siapa yang membeli. Baris demi\u00a0baris.",
    lede: "KUMORA menunjukkan broker mana yang membeli dan menjual setiap saham di Bursa Efek Indonesia, hari demi hari, dan apakah uangnya asing atau domestik. Ikuti uang yang menggerakkan harga.",
    emailLabel: "Email",
    emailPlaceholder: "anda@contoh.com",
    join: "Ambil nomor antrean",
    joining: "Mencetak nomor Anda…",
    privacy:
      "Email Anda hanya kami pakai untuk memberi akses saat nomor Anda tiba. Tanpa newsletter.",
    errorInvalid: "Email itu sepertinya keliru. Periksa lalu coba lagi.",
    errorServer:
      "Mesin antrean tidak menjawab. Email Anda belum tersimpan. Coba lagi sebentar lagi.",
    ticketTitle: "Nomor antrean Anda",
    ticketJoined:
      "Anda sudah masuk antrean. Kami akan mengirim email saat giliran Anda.",
    ticketAlready: "Email ini sudah ada di antrean. Ini nomornya.",
    ticketTaken: "Diambil",
    formCode: "Formulir KM-01 · Slip antrean",
    ledgerTitle: "BBRI · 10 Nov 2026",
    recorded: "Rekaman",
    colTime: "Waktu",
    colPrice: "Harga",
    colLots: "Lot",
    colBuyer: "Pembeli",
    colSeller: "Penjual",
    bigTrade: "Transaksi besar",
    ledgerCaption:
      "Setiap transaksi BBRI pada 10 November 2026 pukul 09:01:48 sampai 09:02:00 WIB, diputar ulang dari rekaman hari KUMORA. [F] asing, [D] domestik.",
    ledgerSummary:
      "318 transaksi BBRI dalam 12 detik. Broker AK, asing, membeli dua kali dengan nilai lebih dari Rp1 miliar masing-masing.",
    printHead: "Mencetak",
    saldoHeading:
      "Dalam dua belas detik, satu broker asing mengambil 22.328 lot.",
    saldoBody:
      "Jumlahkan beli dan jual setiap broker pada dua belas detik yang sama, dan buku ini seimbang seperti buku tabungan. AK, broker asing, membeli sebagian besar yang dijual broker domestik.",
    saldoCaption:
      "Lot bersih BBRI per broker, 09:01:48 sampai 09:02:00 WIB, 10 November 2026. Hari rekaman.",
    colBroker: "Broker",
    colNet: "Lot bersih",
    colValue: "Nilai bersih",
    netBuyer: "Pembeli bersih",
    netSeller: "Penjual bersih",
    indexHeading: "Isi buku selanjutnya",
    indexBody: "Akses Anda membuka seluruh terminal. Berikut tiga bagiannya.",
    index: [
      {
        name: "Market Ocean",
        body: "Satu layar untuk seluruh pasar: peta langsung setiap saham, Sonar yang membaca wall dan sisi berat setiap order book, serta chart footprint per menit dengan sweep di atas order book. Pada hari rekaman, sweep menampilkan broker di baliknya.",
      },
      {
        name: "Sweep alert",
        body: "Bunyi saat sebuah sweep masuk 1% teratas saham itu hari ini, dan tanda di barisnya untuk saham di watchlist Anda.",
      },
      {
        name: "Kepemilikan",
        body: "Siapa pemegang sebuah saham, dari laporan BEI dan KSEI: pemegang utama, asing dan lokal, serta perubahannya.",
      },
    ],
    closeHeading: "Nomor Anda, silakan.",
    closeBody:
      "Akses dibuka sesuai urutan antrean. Ambil nomor sekarang dan simpan tempat Anda.",
    disclaimer:
      "KUMORA menampilkan apa yang terjadi di bursa. Ini bukan saran investasi dan tidak menyuruh siapa pun membeli atau menjual.",
    dataNote:
      "Transaksi di atas berasal dari rekaman running trade BEI milik KUMORA, ditampilkan apa adanya.",
    notFound: "Halaman yang Anda minta tidak ditemukan.",
    goHome: "Buka halaman utama",
  },
} as const

export type Copy = (typeof COPY)[Lang]
