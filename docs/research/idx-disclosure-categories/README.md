# Which disclosure categories IDX's titles support, and how much of each there is

Measured 2026-12-21 for apinrdw/kumora#1100 (spec #1099). It covers every Indonesian disclosure version on Production whose fields were read: 237,881 versions, from 2023-10-20 to 2026-12-21. The 23,310 versions from 2023-07-03 to 2023-10-19 had no fields yet, so they aren't counted; #1101 fills them. Eight versions were `unreadable`.

## Form id can't be the category

Form id marks the issuer's kind of security, not the announcement's kind:

| Form id | Versions | Reads as                                            |
| ------- | -------: | --------------------------------------------------- |
| `10000` |  101,759 | stock                                               |
| `00000` |   66,579 | none (IDX's own notices, structured warrants)       |
| `00010` |   38,516 | fund or ETF                                         |
| `11000` |   21,313 | stock and bond                                      |
| `01000` |    4,605 | bond                                                |
| `0`     |    3,929 | blank (mostly ownership changes filed through KSEI) |
| `-`     |    1,124 | blank                                               |
| `00100` |       56 | (unknown)                                           |

Each category spreads over several form ids. Register reports, for example, sit under both `10000` (31,127) and `11000` (4,257), as ADR 0153 found. So the rules read only the title. Form id can stay a column for checking, but no rule needs it.

## Titles are mostly IDX's fixed ones

There are 16,956 distinct titles. 242 of them, each on 20 or more versions, cover 215,882 versions (91%). The rest is free text that companies type in. Corrections end in `(KOREKSI)` (9,412 versions), so stripping the marker categorizes a correction with what it corrects.

## The proposed list

The rules are first-match-wins, over the lowercased title with `(KOREKSI)`, `(Publish)`, `(Revisi)` and `Ralat` stripped. The rules are in [rules.py.txt](rules.py.txt), and [titles.csv](../../../apps/dashboard/tests/server/disclosures/fixtures/titles.csv), beside the test that holds the rules to it, lists the 242 large titles with their category. The owner settled three choices on 2026-12-21:

- Ad proofs are a category of their own.
- Holder lists go to shareholder structure, not ownership change.
- All 19 categories are kept.

| Category               | All history |    Share | Nov 2026 | What it holds (largest titles)                                                                                            |
| ---------------------- | ----------: | -------: | -------: | ------------------------------------------------------------------------------------------------------------------------- |
| Fund report            |      45,220 |    19.0% |    1,197 | Daily NAV and portfolio, units outstanding, additional ETF listing, liquidity provider activity                           |
| Structured warrant     |      41,703 |    17.5% |      201 | Structured warrants outstanding, term sheet, listing, adjustment, exercise date                                           |
| Register report        |      35,418 |    14.9% |    1,079 | Laporan Bulanan Registrasi Pemegang Efek and its corrections                                                              |
| Offering and listing   |      15,204 |     6.4% |      105 | Pencatatan Saham (12,453), use of offering proceeds, prospectus                                                           |
| Shareholder meeting    |      14,643 |     6.2% |      358 | RUPS plan, call, minutes summary; bondholder meetings                                                                     |
| Financial statement    |      13,698 |     5.8% |      226 | Interim (unaudited, reviewed, audited) and annual statements                                                              |
| Ownership change       |      10,412 |     4.4% |      430 | Laporan Kepemilikan atau Setiap Perubahan Kepemilikan Saham Perusahaan Terbuka (in both cases), Laporan Kepemilikan Saham |
| Notice proof           |       9,831 |     4.1% |      155 | Penyampaian Bukti Iklan: meeting notices, financial summaries, capital increases                                          |
| Public expose          |       8,998 |     3.8% |      266 | Plan, material, results, compliance (annual and incidental)                                                               |
| Exchange inquiry       |       7,204 |     3.0% |      168 | Explanations of volatility, of IDX's questions, of media reports                                                          |
| Management change      |       7,074 |     3.0% |      126 | Audit committee, accountant, directors and commissioners, corporate secretary                                             |
| Material transaction   |       6,325 |     2.7% |      311 | Affiliated and material transactions, other material facts, contracts, subsidiaries                                       |
| Corporate action       |       4,648 |     2.0% |      133 | Dividends, buyback, warrant exercise, rights issues, conversions                                                          |
| Bond and sukuk         |       4,284 |     1.8% |       76 | Maturity, coupons, ratings, bond and government-bond listings, redemption                                                 |
| Annual report          |       3,255 |     1.4% |        8 | Annual, sustainability and ESG reports                                                                                    |
| Company info and press |       3,132 |     1.3% |       65 | Address or name changes, articles of association, press releases, investor material                                       |
| Shareholder structure  |       1,899 |     0.8% |       20 | KSEI holders above 5% and above 1%, Perubahan Struktur Pemegang Saham, Konfirmasi Emiten Grup                             |
| Exchange notice        |       1,801 |     0.8% |       74 | Special monitoring board, lost shares, delisting, index evaluations                                                       |
| Periodic report        |         703 |     0.3% |        1 | Monthly exploration activity, foreign-currency debt                                                                       |
| **Uncategorized**      |   **2,429** | **1.0%** |   **62** | Free text: `Lain-lain`, bare `Laporan (KOREKSI)`, product news, one-off notices                                           |

237,881 versions in all; 5,061 in November 2026.

### Ownership change

This is the category to parse after register reports, at about 430 a month (November 2026). Its rule matches 55 titles, and every one is a holder's or insider's report of their holding or of a change to it, including directors' and commissioners' reports. KSEI's holder lists and `Perubahan Struktur Pemegang Saham` stay out of it. Under form id `0`, 3,929 of these are titled in capitals, which reads as the KSEI-filed form. [idx-company-people-and-groups](../idx-company-people-and-groups/README.md) has a sample.

### Register reports' possible titles

The register-report parse run also reads titles that may be register reports (`MAY_BE_REGISTER_REPORT`) and keeps one when its file is headed as one. Under this list those titles fall in other categories:

- `Perubahan Struktur Pemegang Saham` and its corrections, 538 versions in shareholder structure.
- `Laporan Bulanan Registrasi Pemilik Efek periode …` (1) in periodic report.
- `Persetujuan Registrasi Usaha Patungan` (1) in material transaction.

Ticket #1104 keeps them as register reports' possible titles.

### Limits

- Free-text titles drift, so the Uncategorized share is the measure to watch. Rerun the probe before each rules version.
- A rule reads the title alone. A free-text title that names one kind but files another is counted by its title.
- English-only versions aren't counted. Under the spec they are Uncategorized until their Indonesian version is stored.
