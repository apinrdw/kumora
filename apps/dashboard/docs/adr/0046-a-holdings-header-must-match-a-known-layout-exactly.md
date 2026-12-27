# A holdings header must match a known layout exactly

IDX and KSEI write their report headers the same way month after month: the above-1% report across 9 months, the investor-type report in all 12 months of each layout, and KSEI's file from Jan 2008 to Oct 2026. So a header must match a known layout's every label exactly (KSEI's byte for byte), or the month fails. Any other label is a layout change, not a variant to tolerate, and failing means a changed layout never stores wrong numbers. The daily above-5% report is held to the same rule: a header or subheader that differs fails the day. Its header may sit below a disclaimer, as it has since 30 Nov 2026 (2 languages, 16 items and headings): between the title and the header, a row holding a text in A alone is skipped whatever it says, and the first row that holds more is the header. The PDFs it was published in before (ADR 0202) have the same labels, checked on every page that has the header: some have it on the first page alone.

Sites:

- `apps/dashboard/src/server/holdings/above-1.ts`
- `apps/dashboard/src/server/holdings/above-5.ts`
- `apps/dashboard/src/server/holdings/above-5-pdf.ts`
- `apps/dashboard/src/server/holdings/investor-type.ts`
- `apps/dashboard/src/server/holdings/ksei.ts`

Source: apinrdw/kumora#357, apinrdw/kumora#397, apinrdw/kumora#473
