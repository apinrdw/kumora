# The above-5% list is read from its PDF before the xlsx reports

IDX lists its daily above-5% report as an xlsx file from 29 May 2026. From 7 Dec 2023 to 8 Jun 2026 it published the same list as a disclosure titled `Pemegang Saham di atas 5% (KSEI)`: a PDF of KSEI's letter and then the table, with the xlsx's title, its two header rows and its 18 columns. The disclosure archive already holds them, so the above-5% parse run reads those too, into the same above-5% days, and Daily holders, Investor Tides and KSEI moves start on 6 Dec 2023 (apinrdw/kumora#1175). Of the 697 files on 27 Dec 2026 it reads 690, which give 561 of the 566 days they cover.

- **One table, two readers.** The PDF is read into the cells the xlsx has (`above-5-pdf.ts`), and both go through the same checks and the same resolving of ambiguous counts (`above-5.ts`). A count the export misread prints in the PDF with its trailing zeros gone: `441,4` is 441,400, and `863` is itself or 863,000. A count printed as `4,475` is read as written: the smallest any of the days holds is 447,500, so none was misread that way. For 29 May and 2 to 5 June 2026, which have both, every holder's and account's shares and percentage agree, except that the PDF lists one holder of NOBU in a second block, which the stock page shows as one holder (ADR 0131). The texts differ in about 40 holder names a day, mostly in punctuation the holder key drops, and in the nationality or domicile of a few accounts.
- **A cell is found by its borders.** Every cell's are drawn, and a page with other than 19 column borders fails the day. Text is placed word by word by its glyphs' widths, since some lists draw a row's cells as one string.
- **A failure quotes no cell.** The table has the holders' home addresses in two columns. They are never read past their labels, and a page is refused where text crosses its column's border, or an address comes within 0.9 points of the nationality beside it (1.02 at the nearest in the 697 files). A page read wrongly could still put one in another column, so a failure read from a PDF names the stock, row and column and shows `…` for the text. An xlsx's still quotes the cell.
- **A day comes from the table's title**, never from the disclosure's date, one to twelve days later. `above_5_disclosure` keeps each file's day, or why it has none, by the reader's version, so a run opens a file once to date it and once to parse it. A file with no day is a parse failure of the run that read it, named by its disclosure's key, as no parse coverage cell can show it and the day it was published is another list's. `above_5_disclosure` keeps the reason where that run stops before it ends. Two of the 697 have none, and neither is the list.
- **The archive's xlsx stands for a day it has**, and of two PDFs of one day the last published: IDX corrected some, under the same title or a longer one.
- **A missing day stays a gap** (the owner's choice, 27 Dec 2026): 19 trading days were never published as either. The next day's moves are against the last day held. Rebuilding a missing day from the next list's previous-day columns was rejected, since they leave out every holder that left that day.
- **The previous trading day is the list's own word before 2025**, where IDX's schedule doesn't reach, held only to the 31 days before it. From 2025 on it must be the schedule's, but for the first trading day of 2025, whose previous one is in 2024.
- **A day before 29 May 2026 is never late** (ADR 0151): no archive run can bring one that IDX never published.

Every day is parsed before any day's moves are derived, once each (ADR 0134). The files' days, the parsed days and the derived ones are each stored as they are done, so a run that is stopped goes on in the next.

Rejected: storing the PDFs' days in the shareholding archive as reports of its own. Its history is of what IDX's report list held (its versions, coverage and missing reports), and the file would be kept twice.

Undoing this means dropping every day before 29 May 2026 and what is derived from it.

Sites:

- `apps/dashboard/src/server/holdings/above-5.ts`
- `apps/dashboard/src/server/holdings/above-5-pdf.ts`
- `apps/dashboard/src/server/holdings/parse-steps.ts`
- `apps/dashboard/src/server/shareholding/above-5-disclosures.ts`
- `apps/dashboard/src/server/shareholding/expected-reports.ts`

Source: apinrdw/kumora#1175
