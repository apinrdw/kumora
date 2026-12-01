# Where directors, subsidiaries and beneficial owners of listed companies are published

Research for [#789](https://github.com/apinrdw/kumora/issues/789). Everything was read on 2026-12-01 from a machine in Indonesia, with plain `curl` and a generic `User-Agent`, without signing in. "Measured" marks what I counted or compared. Everything else is what the linked source says. I am not a lawyer, and nothing here is legal advice.

## Answer

- **All three are public, in IDX disclosures Kumora's disclosure archive is built to hold.** The archive reaches back to 3 July 2023 ([ADR 0142](../../../apps/dashboard/docs/adr/0142-disclosure-runs-backfill-the-newest-incomplete-days.md)). Its production contents were not read.
- **Beneficial owners:** each company's monthly register report (LBRE, form E009) ends with a table of its individual controllers. It is a dated PDF. Filings as far back as June 2023 name the final owners too, as bare names. The fuller table (route and percentage) dates from spring 2026.
- **But IDX doesn't publish one kind.** The same rule collects the beneficial owner of every holder of 10% or more, and IDX gives that out only on request. It isn't the same as the public table.
- **Directors and commissioners:** IDX's company profile JSON has the current list. The dated source is the board-change form (E036).
- **Subsidiaries:** the profile JSON has them too, undated and often messy. The dated source is note 1 of each financial statement, a PDF. The XBRL files of the one company checked don't hold the list.
- **The profile JSON has no date anywhere.** It can't serve an as-of day unless Kumora snapshots it, and only from the first snapshot on.
- **Names match a holder key well for plain names and badly for titled ones.** Of 148 board seats in 12 companies, 6 belong to a holder of 1% or more of the same stock, and 5 of those 6 match. Dotted degrees defeat the key.
- **Single-word names are the false-merge risk.** 11 of the 148 seats have one-word keys (`RUDY`, `SUSANTI`).

| Item                           | Best dated source                      | Best current source             | Sign-in or block                | Shape         | Changes                                          | Dated                     | Recommendation                           |
| ------------------------------ | -------------------------------------- | ------------------------------- | ------------------------------- | ------------- | ------------------------------------------------ | ------------------------- | ---------------------------------------- |
| Directors and commissioners    | Board-change form E036, via disclosure | IDX `GetCompanyProfilesDetail`  | None on `www.idx.id`            | PDF; JSON     | On each change; profile irregular                | E036 yes; profile no      | Third: snapshot the profile              |
| Subsidiaries                   | Financial statement, note 1            | IDX `GetCompanyProfilesDetail`  | None on `www.idx.id`            | PDF; JSON     | Each reporting period; profile unknown           | Statement yes; profile no | Second, from the same snapshot           |
| Beneficial owners (company)    | LBRE E009                              | The newest LBRE                 | None on `www.idx.id`            | PDF           | Monthly, by the 10th; corrections between months | Yes: month end            | First: in the disclosure archive's scope |
| Beneficial owners (10% holder) | None public                            | None public                     | On request to IDX               | Unknown       | Monthly, by the 10th                             | Unknown                   | Leave it out                             |
| Beneficial owners (any firm)   | None                                   | AHU search (Ministry of Law)    | Form with reCAPTCHA: stopped    | Page, unknown | At least yearly by rule                          | Unknown                   | Leave it out                             |
| Ownership changes (POJK 4)     | KSEI-filed LK disclosures              | Same                            | None on `www.idx.id`            | PDF           | Event by event                                   | Yes: transaction date     | A check on LBRE freshness                |
| Issuer websites                | None uniform                           | Each issuer's own page (AADI's) | None on the one tried           | HTML; image   | Unknown                                          | Partly                    | Leave them out                           |
| KSEI                           | None found                             | None found                      | Not reached                     | None          | Unknown                                          | Unknown                   | Nothing to archive                       |
| OJK                            | None usable                            | None usable                     | Rejected by the site's firewall | Unknown       | Unknown                                          | Unknown                   | Nothing to archive                       |

## How the fetching stands today

Measured on 2026-12-01:

- `www.idx.co.id` answers a plain `curl` with `403` and a Cloudflare "Just a moment..." page. I stopped there, sent no browser-like headers, and did not retry it.
- `www.idx.id`, IDX's other host, answered every API and file request below with `200` and no challenge. That agrees with [idx-kepemilikan-listing.md](../idx-kepemilikan-listing.md), and the production Worker already reads it.
- The profile and announcement responses send `cache-control: public, max-age=300`. `/robots.txt` on `www.idx.id` is a `404`.

## A. Directors and commissioners

### IDX company profile

```
GET https://www.idx.id/primary/ListedCompany/GetCompanyProfilesDetail?KodeEmiten=AADI&language=id-id
```

It needs no sign-in. It returns one JSON object per code: 7.5 to 57 KB for the 12 codes read (AADI, ADRO, ASII, BBCA, BREN, BRPT, BYAN, CUAN, DSSA, GOTO, TLKM, UNTR). It is the detail call beside the `GetCompanyProfiles` list the sector cron already reads.

| Field            | Keys                                                      | Notes                                                                    |
| ---------------- | --------------------------------------------------------- | ------------------------------------------------------------------------ |
| `Direktur`       | `Nama`, `Jabatan`, `Afiliasi`                             | `Afiliasi` is `true` in all 78 director rows I read, so it tells nothing |
| `Komisaris`      | `Nama`, `Jabatan`, `Independen`                           | 70 rows in 12 codes                                                      |
| `KomiteAudit`    | `Nama`, `Jabatan`                                         | Out of the question's scope                                              |
| `PemegangSaham`  | `Nama`, `Kategori`, `Jumlah`, `Persentase`, `Pengendali`  | Holders above 5%, treasury, public, and each insider's own stake         |
| `AnakPerusahaan` | `Nama`, `Persentase`, `BidangUsaha`, `Lokasi`, and others | See B                                                                    |
| `Sekretaris`     | Name, phone, email                                        | Personal contact data. Not needed                                        |
| `Profiles`       | Address, tax number, phone, email                         | Not needed                                                               |

There is no date, version or update field for any list. The only dates belong to auditors, dividends, bonds and the listing.

- **Shareholder rows follow the newest LBRE.** Measured: in 6 of 6 codes compared (AADI, ASII, BREN, BYAN, DSSA, GOTO) the profile's rows equal the LBRE for the end of October 2026.
- **They lag events.** PT Adaro Strategic Investments reported selling all 41.0965% of AADI on 10 November 2026 (see C). On 1 December the profile still lists it at 41.0965%.
- **The lists inside one profile disagree.** UNTR's `PemegangSaham` still has a commissioner who isn't in its `Komisaris` list.
- **How often the board lists change is unknown.** One day's reading can't show it, and IDX publishes no change feed.

Sample: [company-profile-sample.json](company-profile-sample.json), trimmed to BYAN, CUAN and TLKM rows.

### Board-change disclosures (E036)

IDX's announcement list returns each change under "Perubahan Pengurus":

```
GET https://www.idx.id/primary/ListedCompany/GetAnnouncement?kodeEmiten=&emitenType=*&indexFrom=0&pageSize=8&dateFrom=20261115&dateTo=20261201&lang=id&keyword=Perubahan%20Pengurus
```

- Measured: 8 entries between 15 November and 1 December 2026. One is a correction. Six attachments are named `E036`, and two use an older name.
- The PDF is a generated text form with one table each for directors and commissioners. Each row has the name, the general-meeting date, the term's start and end, the term number, the status (`Pengangkatan Kembali`, `Perubahan`), the position, the person's predecessor, and affiliation.
- It is dated several ways: the publish time, the meeting date, the term dates, and sometimes a later effective date in the remarks. TCID's form was filed on 24 November 2026 for a meeting on 19 May. One remark says an appointment took effect on 19 November.
- The one form I opened has 7 directors and 6 commissioners, one of them with a term that ended on 30 June 2026. Whether a form always lists the whole board is unknown. Older filings have other forms.
- Related entries come under "Perubahan anggota Direksi dan/atau..." and "Pengunduran Diri..." (form E019). I read their titles only.

Sample: [board-change-e036-sample.csv](board-change-e036-sample.csv), one row of [TCID's form](https://www.idx.id/StaticData/NewsAndAnnouncement/ANNOUNCEMENTSTOCK/From_EREP/202611/20261124_TCID_E036_77a88aae-d248-4cbe-b07f-b46d3ba181bf-20261124150553.pdf).

### What the LBRE adds, and doesn't

The LBRE's insider table isn't a board list. Measured: BYAN's has 6 people against 13 on its profile, GOTO's 7 against 13, and DSSA's has a single `-`. It carries stakes below 1%, so its people are the privacy question below.

### Rule behind it

[POJK 33/POJK.04/2014](https://peraturan.bpk.go.id/Details/129842/peraturan-ojk-no-33pojk042014-tahun-2014) on directors and commissioners is in force from 8 December 2014, by the BPK record (the audit board's law database). I searched its [text](https://peraturan.bpk.go.id/Download/120717/POJK%2033.%20Direksi%20dan%20Dewan%20Komisaris%20Emiten%20Atau%20Perusahaan%20Publik.pdf) for "mengumumkan" and "situs web". What came back requires a board's guidelines and code of ethics on the issuer's site, not its roster. I found no rule that names E036 or its deadline.

## B. Subsidiaries

### Financial statement, note 1

AADI's statement for 30 September 2026 was published on 30 October 2026. It is a 139-page text [PDF](https://www.idx.id/StaticData/NewsAndAnnouncement/ANNOUNCEMENTSTOCK/From_EREP/202610/20261030184823-64875-0/FS%20Adaro%20Andalan%20Indonesia%20Tbk%20-%2030%20September%202026.pdf), reached through the announcement list. Note 1(b), "Struktur grup", lists each subsidiary with its domicile, business, year of commercial operation, effective ownership at 30 September 2026 and 31 December 2025, and total assets. It splits direct from indirect holdings.

- It is dated twice: by the statement date and the publish time. Each reporting period adds one.
- It is a bilingual layout with names split over lines and short names in quotes (`PT Adaro Persada` / `Mandiri ("APM")`). A parser must rejoin them. Other issuers' layouts differ, and I read only AADI's.
- The percentage is effective, so it doesn't say which subsidiary holds which.
- **XBRL doesn't hold it.** Measured: AADI's `FinancialStatement-2026-III-AADI.xlsx` has 2,907 shared strings. The only ones naming Adaro are the company itself and two bonds. Its general sheet gives the controlling shareholder as a category (`National Corporation`), not a name. I checked no other company's and did not open `instance.zip`.

Sample: [financial-statement-subsidiaries-sample.csv](financial-statement-subsidiaries-sample.csv), three rows.

### IDX company profile

`AnakPerusahaan` in the same profile JSON. Measured on 425 rows in 12 codes:

- All 12 codes have rows, from 7 (BBCA) to 129 (DSSA).
- 425 rows hold 370 distinct company-and-name pairs. The repeats are all TLKM's: 55 of its 69 rows repeat a name. Two rows of one subsidiary differ in total assets (56,790 and 57,010 billion), which looks like several periods kept together, with no date to tell them apart.
- 53 names carry stray tabs, line breaks or edge spaces (`PT Kreasi Jasa Persada\r\n`). The key's `split(/\s+/)` removes them.
- AADI's `JumlahAset` for PT Adaro Indonesia is 1,815,781. The September statement says 2,160,693 and December 2025 is 1,645,056. So the profile's date is neither.

Sample: in [company-profile-sample.json](company-profile-sample.json).

### Annual reports

I didn't open one. They carry the same lists once a year, and OJK's page for the rule on them was rejected (see D).

## C. Beneficial owners

### The rule

[Kep-00052/BEI/04-2026](https://www.idx.id/Media/3p5oj14z/signed_sk_perubahan_ketentuan_laporan_bulanan_kegiatan_registrasi_kepemilikan_saham.pdf), issued and in force on 1 April 2026 for the period 30 April 2026, amends IDX rule I-E (Kep-00087/BEI/12-2025). I read the amendment itself. I could not find the December 2025 text.

- I.5: a "Pemilik Manfaat" is an individual-level controller ("pengendali tingkat individu").
- III.1.4: the monthly report is due by the 10th of the next month. It holds controllers down to the individual (III.1.4.1), holders of 5% or more (III.1.4.2), each director's and commissioner's shares (III.1.4.3), the controller's affiliates below 5% (III.1.4.4), and the beneficial owner of each holder of 10% or more (III.1.4.5).
- III.1.8: IDX does not publish investor IDs (SID) or anything filed under III.1.4.4.
- III.1.10: what is filed under III.1.4.5 is available to interested parties only, on request to IDX, by its procedure. The [joint OJK, IDX and KSEI release of 2 April 2026](https://www.ksei.co.id/storage/208208/OJK,-BEI,-dan-KSEI-Tuntaskan-Empat-Agenda-Penguatan-Transparansi-Pasar-M....pdf) says the same: not published. I asked for nothing.
- III.1.9: IDX may publish what companies file under the rule, subject to law.

I found no other IDX or KSEI beneficial-owner publication in 2026. The search was a handful of queries, so this is "not found", not "does not exist".

### The public table in the LBRE

The LBRE PDF's last section is "Pemilik manfaat (pengendali tingkat individu) yang terdiri dari satu pihak atau kelompok yang terorganisasi dari [company]". It is the III.1.4.1 chain. It has the person, an address, whether they hold directly, the direct holder, and a percentage.

- **Fetched:** the LBRE for the end of October 2026 for all 12 codes, each with a table. It is filed under "Laporan Bulanan Registrasi Pemegang Efek" in the announcement list. Files are 42 to 70 KB, 18 to 24 pages, generated text (iText).
- **Monthly, with corrections.** BREN filed 7 LBREs between September and November 2026, and two arrived on each of 22 and 27 October. A reader takes the month the PDF names and the latest publish time.
- **Not always filed under its own name.** AADI's entry of 12 October 2026 has that subject, but its file is named "Laporan Informasi dan Fakta Material".
- **History.** Five older BBCA files were opened. June 2023 and December 2024 end in "Penerima Manfaat Akhir dari Kepemilikan Saham", a numbered list of names with no route or percentage. March 2026 as filed on 10 April has neither list nor table. The March correction filed on 30 April and the April 2026 report have the new table. The 2021 rule I-E already asked for the "ultimate beneficial ownership" name ([III.1.4.5](https://www.idx.id/media/9622/peraturan_i_e_kewajiban_penyampaian_informasi.pdf), in force on 1 February 2021). The announcement list's oldest BBCA entry is from July 2023. No other company's older file was opened.
- **It changes.** BBCA's April 2026 table has two people. October's has one.
- **What it is not.** It isn't the 10% holders' list. BREN's table names one person with 0.111% held directly, and doesn't show the route through PT Barito Pacific Tbk's 64.637%.
- **It can be empty of people.** ASII and UNTR put a pointer to free text in the name cell. Both texts say no individual meets the definition. TLKM's row is the state, at 0.521%.
- **It can be wrong.** BYAN's table says 30.31% held directly. The same PDF, the profile and the above-1% report say 8.3% for the same person. The PDF doesn't explain it: it shows the same person going from 40.251% to 8.3% that month.
- **It can be stale in days.** On 10 November 2026 PT Adaro Strategic Investments filed that it sold all 3,200,142,830 AADI shares that day to simplify the holding structure. The October table, filed on 9 November, has 11 people behind it at 41.096%.
- **Group rows.** AADI's table has 49 rows for 11 people. Each person repeats for each holder, with the holder's percentage, not the person's. Summing rows overstates holdings many times.

Sample: [lbre-beneficial-owner-sample.csv](lbre-beneficial-owner-sample.csv), 9 rows with addresses removed. The PDF is an archived disclosure, such as [AADI's](https://www.idx.id/StaticData/NewsAndAnnouncement/ANNOUNCEMENTSTOCK/From_EREP/202611/d2c3437e65_5169aee32d.pdf).

### Ownership-change reports (POJK 4/2024)

KSEI files these into the same list, titled "LAPORAN KEPEMILIKAN ATAU SETIAP PERUBAHAN KEPEMILIKAN SAHAM PERUSAHAAN TERBUKA". The form cites POJK 4/2024 and has the reporter, a controller flag, a group-members field, direct or indirect holding, the transaction date and the voting share before and after. Five were filed for AADI on 10 November 2026. I opened one. The field for group members was empty there. How far back they go is unknown.

Sample: [ownership-change-sample.csv](ownership-change-sample.csv), one row of [the filing](https://www.idx.id/StaticData/NewsAndAnnouncement/ANNOUNCEMENTSTOCK/From_KSEI/LK-10112026-7602-00.pdf-0.pdf).

### Ministry of Law register (AHU)

- [`bo.ahu.go.id`](https://bo.ahu.go.id/) redirects to a sign-in page. I stopped. It links a public search.
- [`ahu.go.id/pencarian/profil-pemilik-manfaat`](https://ahu.go.id/pencarian/profil-pemilik-manfaat) loads without sign-in. It searches one corporation at a time by type and exact name, and posts a Google reCAPTCHA v3 token. I did not submit it, so what a result shows, its dates and its price are unknown. No sample.
- The [law on it](https://peraturan.bpk.go.id/Details/73583/perpres-no-13-tahun-2018) (Perpres 13/2018, in force since 5 March 2018) says in Article 29 that anyone may ask for beneficial-owner information, under the public-information law. BPK shows no amendment or repeal.
- [Permenkum 2/2025](https://peraturan.bpk.go.id/Details/314767/permenkum-no-2-tahun-2025), in force since 4 February 2025, makes each corporation update its beneficial owner once a year.
- **Price.** [PP 30/2026](https://peraturan.bpk.go.id/Details/351388/pp-no-30-tahun-2026) (in force on 1 August 2026, [text](https://peraturan.go.id/files/pp-no-30-tahun-2026.pdf)) charges Rp500,000 for a company's full record and Rp100,000 for its last change. A bulk line charges Rp5,000,000 per 100 companies. A text search of the scanned law found one fee naming "Pemilik Manfaat", for lifting a block, and none for looking one up. BPK shows PP 45/2024 as partly revoked by it.
- It covers private companies behind holders, which the LBRE doesn't. One search a time against 900-odd stocks, behind a captcha, is not something to archive.

### Issuer websites and KSEI

- **AADI's site** (found in the profile) was the only one opened. Its [directors page](https://www.adaroindonesia.com/pages/view/direksi.html) is HTML with the names and biographies, some dated 31 December 2025. Its [group structure page](https://www.adaroindonesia.com/pages/view/struktur-perusahaan.html) is a JPEG. Pages differ by issuer, so there is no one parser. Terms of use: not read. No sample.
- **KSEI:** two guessed addresses for per-security pages answered `404`. [ksei-statistik-kepemilikan-listing.md](../ksei-statistik-kepemilikan-listing.md) lists what KSEI publishes: balances by investor type, no names. No source found.

## D. How names match a holder key

`holderKey` (`apps/dashboard/src/server/holdings/holder-key.ts`) was run as it stands, against all 7,149 rows of IDX's above-1% report for 30 October 2026 ([file](https://www.idx.id/Media/wlef2nvt/peng-2026-10-00029-satu-persen.xlsx)). The beneficial-owner names were copied by hand from the 12 PDFs. "Same stock" means the key is in that stock's rows.

| Names compared                                                 | Rows | Match a holder of the same stock | Misses                                                                                                                          |
| -------------------------------------------------------------- | ---: | -------------------------------: | ------------------------------------------------------------------------------------------------------------------------------- |
| Profile directors and commissioners (seats)                    |  148 |      5 of 6 who should hold ≥ 1% | `Dato' Dr. Low Tuck Kwong` (key `DATO DR KWONG LOW TUCK`) against `LOW TUCK KWONG`                                              |
| Profile "Lebih dari 5%"                                        |   18 |                               14 | Old name in brackets (`PT Alamtri ... (sebelumnya bernama ...)`); `Investment`/`Investments`; `SURYADANA`/`SURYADAYA`; BNY `DR` |
| Profile insiders of 1% or more                                 |    6 |                                4 | `Edwin Soeryadjaja` against `EDWIN SOERYADJAYA`; `DATO' DR LOW TUCK KWONG`                                                      |
| LBRE direct holders of 1% or more                              |    8 |                                7 | `Dato' DR. Low Tuck Kwong`                                                                                                      |
| LBRE holders named as the route, 1% or more                    |   11 |                               10 | `PT Alamtri Resources`, cut short in the PDF                                                                                    |
| Profile insider rows against the same profile's own board list |  106 |                               99 | See below                                                                                                                       |

The 6 are the board members whose own stake in the profile is 1% or more, so a member who holds through a company isn't counted.

**Mismatches seen**

- **Titles and degrees.** The key drops `SH`, `SE`, `MM`, `IR`, but not `S.H.`: dots become spaces, so `Hendarman S.H.` is `HENDARMAN S`. `Dr. Hendrikus Passagi, S.Sos, S.H., M.H., M.Sc.` is `DR HENDRIKUS M M PASSAGI S S SC SOS`. 8 of 148 seats keep a title or degree (`Ph.D.`, `Dr.-Ing.`, `Dato'`, `M.A.`). `DR` is kept on purpose, for TLKM's depositary account.
- **Spelling.** `Edwin Soeryadjaja` and `Edwin Soeryadjaya`, in one ADRO profile. `Rizal Malarangeng` and `Mallarangeng`, in one TLKM profile. The LBRE adds `Edwin Soeryadjaya*`: the key keeps the asterisk, a separate holder.
- **Short and long forms.** `FXL Kesuma` (ASII) and `Frans Kesuma` (UNTR) look like one person, and no key links them. The same profile has `Alastair Gordon Christopher Mcleod` and `ALASTAIR G.C. MCLEOD`, `Lincoln Lin Feng Pan` and `Lincoln Pan`, and `Subur Tan` with two different alias phrases.
- **Word order** is not a mismatch: `Tan Hendra Soetjipto` and `HENDRA SOETJIPTO TAN` are one key.
- **PT, Tbk and case** are not mismatches. A former name in brackets is.
- **Names cut in the LBRE PDF.** Long cells are clipped in both languages: `DATO' DR LOW`, `PT SUMBER SURYADANA`, `Jardine Matheson`. The profile has these in full. Parsing names out of the PDF's holder tables is unsafe, and the beneficial-owner table clips the holder named as the route.
- **One-word names.** 11 of 148 seats have one-word keys, for 10 different keys. `Susanti` (AADI director) matches a 1.66% holder of TCPI, and `Rudy` (ASII and UNTR) matches holders of TOSK and TOYS. I found nothing that shows they are the same people. The map would draw them as one.
- **The same person in several companies** works: 8 keys sit on more than one of the 12 boards, such as `BUDI BOWOLEKSONO` on AADI and ADRO. So would namesakes.
- **Board members who hold 1% or more elsewhere.** 7 seats match a holder of another stock only, 3 of them by the one-word names above. Ties of this kind are the risk the owner accepted in ADR 0143, for holders. A roster multiplies the names exposed to it.

**Subsidiaries.** 370 distinct subsidiary keys. 17 are also holders in the above-1% report, 20 holdings in 19 stocks, such as `PT Energia Prima Nusantara` (UNTR) with 26.55% of ARKO. 10 are themselves listed companies. All 10 subsidiaries named `Tbk` have the same key as an issuer name, so a subsidiary can join a stock as well as a holder. Three of the 17 (AALI, UNTR and MTEL) hold their own shares. A holder the key missed can't be counted without another list.

**Beneficial owners.** The 12 tables name 19 people and the state. 7 have an above-1% row somewhere in the market, one more does under a different name (`LOW TUCK KWONG`), and 11 have none. The key `IMANTO L NY P R RACHMAT T` matched because the report prints the same full form. So a map of them mostly adds people below 1%.

## E. Terms of use

[IDX's Terms of Use](https://www.idx.id/primary/page/en/terms-of-use/), re-read on 2026-12-01, still hold what [idx-company-logos.md](../idx-company-logos.md) and [idx-sector-classification.md](../idx-sector-classification.md) quote:

> Users are prohibited from using or disseminating Information and or data obtained from Website to other parties for commercial purpose without prior written consent from Indonesia Stock Exchange and or the original owner [...]. The use of Information, including information and or data citation not for commercial purposes is permitted by mentioning the complete source accompanied with the date of Users access [...] and do not use the web scrapping/crawling method.

- They also say the site covers the last three years and refer older data to TICMI.
- The owner accepted this exposure for the shareholding, sector, special-board and disclosure crons ([ADR 0009](../../../apps/dashboard/docs/adr/0009-the-owner-accepted-idx-s-terms-of-use-exposure.md)). The disclosure one covers the LBRE, E036, LK and financial-statement PDFs. It doesn't cover a per-company profile cron, which is about 950 requests a run, the closest thing yet to the crawling the terms ban. That was a new owner decision, since given (see "Owner decisions").
- Nothing in the terms forbids citing IDX data non-commercially with its source and date, and I kept small samples on that reading. Each is a handful of rows, and the sources and the day are on this page. The profile JSON holds its own in `_source`.
- AHU's and AADI's terms were not read. KSEI's have nothing about its data, by the KSEI note.

## F. Privacy

[UU 27/2022](https://peraturan.bpk.go.id/Details/229798/uu-no-27-tahun-2022) (PDP law, in force on 17 October 2022, [text](https://peraturan.bpk.go.id/Download/224884/UU%20Nomor%2027%20Tahun%202022.pdf)):

- Article 4(3): a full name is general personal data. Article 4(2) puts personal financial data in the specific class. Its explanation names savings, deposits and loans "but not limited to" them, so whether a shareholding counts is unknown.
- Article 16(1): processing includes collecting, storing, showing and spreading. Article 16(2) wants limited, specific, accurate and current processing.
- Article 20(2): a controller needs one of six bases. Two that could apply are a public-interest task under law (e) and another legitimate interest (f), weighed against the person's rights. Consent (a) isn't there for these people. I found no basis or exemption for data that is already public.
- Article 2(2) exempts individuals' private or household processing. A public site with members is a different thing. Whether the owner's stage counts is a question for a lawyer.
- Article 65(2) and 67(2): unlawfully disclosing someone else's personal data is an offence, up to four years or Rp4 billion. Article 74 gave controllers two years from promulgation to comply.
- What I did not find: an implementing regulation, or an authority's guidance about public registers. Not searched further.

For people who hold no 1% stake:

- **LBRE PDFs hold home and office addresses.** One table prints a person's street address that isn't the company office. The archive is built to store these PDFs already. Any parsed copy should drop the address column at the parser, not at the page.
- **Directors and commissioners** act in a public role the exchange already publishes, so a name and a position is the light case. Their own stakes below 1% are public in the profile and the LBRE, and are the heavier case.
- **Family members and beneficial owners** are private people, 11 of 19 of whom hold no 1% stake under their key. This was the group to ask the owner about before drawing (see "Owner decisions").
- **Corporate secretaries** come with phone and email. Never needed.
- **Accuracy.** Article 16(2) wants accurate, current data. BYAN's wrong percentage and AADI's outdated table show that the source fails at that at times. Show the period with each fact.
- The samples here name five people with at least 1% of a listed stock and one company president, and hold no addresses, phone numbers, emails, tax numbers or birth dates.

## Recommendation

1. **Beneficial owners: archive nothing new. Parse the LBRE first.** It is dated monthly, the fuller table reaches from spring 2026 and the bare names further, and the disclosure archive covers it. Show a table as of its month end and its publish time, never as a live fact. Leave out the 10% holders' list: IDX doesn't publish it. Parse the company table only from an allow-listed layout, drop addresses, and refuse rows with a pointer instead of a person. Match only where the key has two or more words.
2. **Subsidiaries: archive a snapshot of the profile JSON, dated by Kumora. The owner has accepted the crawl.** Use it only for names of subsidiaries that are listed or that hold 1% of something: in the 12 codes that is 10 names that are stocks and 17 that are holders, some of them both. Financial statements are the dated alternative, but one PDF layout per issuer is a poor first step. For a past day there is no other source.
3. **Directors and commissioners: the same snapshot, third.** The E036 PDFs in the disclosure archive's scope can rebuild history later. Draw a board edge only from the snapshot, and only where the key has two or more words after removing titles. Widen the key before that (see below), or 8 in 148 seats never match.
4. **Leave out AHU, issuer websites, KSEI and OJK.**

A change to the key for `S.H.` and `Dr.` and the asterisk is a separate decision. It changes ADR 0143's stored keys and bumps two parser versions.

## Owner decisions

Given on 2026-12-01, after reading these findings. Nothing is built yet.

- The trimmed samples may be public in this repo.
- A snapshot of the profile JSON, about 950 requests a run, is accepted. ADR 0009 doesn't cover it yet: the change that builds the snapshot updates it.
- The map may draw beneficial owners who hold no 1% stake.

## Unknown

- How often the profile's board and subsidiary lists are refreshed, and how soon after an E036. It needs snapshots over weeks.
- Whether every company's E036 lists its whole board, and how E019 filings differ.
- Whether every company files the table: 12 of 12 large companies do. No small one was read.
- What the AHU search shows, whether it is dated, and its price. It stops at a captcha.
- What a request to IDX for the 10% holders' owners costs or returns.
- **OJK:** `ojk.go.id` answered four addresses (a press release, two regulation pages and a circular) with "Request Rejected". I stopped. So POJK 4/2024 and the annual-report rule were not read at OJK. Kep-00052 and the LK form cite POJK 4/2024, the only evidence here.
- The December 2025 text of I-E, and whether a later rule changes it.
- Whether other issuers' notes or XBRL files hold subsidiaries in a form to parse.
- Whether the people in a one-word match are the same: nothing public here says.
