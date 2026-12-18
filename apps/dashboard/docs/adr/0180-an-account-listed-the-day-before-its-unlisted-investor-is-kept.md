# An account listed the day before its unlisted investor is kept

A holder IDX lists for the first time has `-` as its previous day's combined shares and %, and `-` as every account's previous count. The 11, 14 and 15 Dec 2026 reports hold 36 such rows. The 14 Dec report breaks this once. MYOH's ST INTERNATIONAL CORPORATION, listed on 11 Dec at 1,302,479,275 shares (59.03%) through one Mirae account (ADR 0158), has `-` as its previous combined and % and as Mirae's previous count. Its Mandiri account, which is listed for the first time, has a previous count of 98,342,916, with a Perubahan of 0. The report date's columns agree with each other and with 11 Dec's, and 15 Dec's report is consistent again. It is the same investor: IDX misprinted the day before.

The parser failed the whole day ("is listed while its investor isn't on the previous day"), which left every stock without 14 Dec. The previous day's columns are only a check: the parser stores the report date's, and holder moves come from the stored days. So when a block's previous combined and % are both `-`, each account's Perubahan is now checked against that account's own previous count, and an account with `-` there needs a `-` Perubahan. Any reading of the count that fits passes, since nothing is stored from it. Everything else still fails the day: only one of the previous combined or % being `-`, or a Perubahan that fits no reading.

The alternatives were to check the block against the stored previous trading day instead, which makes a day's parse depend on another day's, or to leave the day failed until IDX publishes another version.

Sites:

- `apps/dashboard/src/server/holdings/above-5.ts`

Source: none
