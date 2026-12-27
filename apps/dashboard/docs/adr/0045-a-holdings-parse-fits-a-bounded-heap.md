# A holdings parse fits a bounded heap

Parsing a holdings report, KSEI's or one of IDX's, takes at most 40 MiB of heap (`PARSE_HEAP_MIB`), the parser's own modules included, so the Worker's 128 MiB still holds the archived file and the run around it. Each input cap keeps a parse under that bound, set at a multiple of the largest real data: an entry inflates to at most 8 MiB, its inflater's own output cap; a zip's central directory takes at most 64 KiB; shared strings inflate to at most 1 MiB; the above-1% report holds at most 15,000 rows, with an `INVESTOR_NAME` of at most 256 characters and other text of 128; the daily above-5% report holds at most 8,000 rows (2.5× the 3,188 of its largest day), each storing a holder's and an account's names of at most 256 characters and other text of 128, and leaves at most 8 share counts of a block's side ambiguous; a month lists at most 2,000 stocks in any report; and a classification header label or issuer name is at most 256 characters. `tests/server/holdings/bounded-heap.ts` checks the bound: 20,000 rows of 256-character texts, or two 8 MiB parts, took a parse past it, and so did 12,000 above-5% rows. Each parse there runs in a Node worker thread bundled by Vite, about 11 MB live before it parses. Until 26 December 2026 the bound was 48 MiB and Node loaded the worker module by module, which took 27 MB of it, so the largest two-byte sheet had 3 MB to spare and failed CI at random. Bundled at 48 MiB, a parse that kept a second copy of that sheet's text would pass; at 40 it failed 40 of 40 runs on CI's Node 24, and 22 of 40 on Node 26, whose limit is looser. No parse failed at 32 MiB (apinrdw/kumora#1148).

An entry is inflated by `node:zlib` with `maxOutputLength`, not by `DecompressionStream`: workerd's inflates all it is handed off the heap before any of it can be counted, so a cap counted on what came out refused a 1 MB zip after 1,101 MiB and a 2 MB one after 2,086 (workerd 1.20261026.1, 2026-12-02), where the output cap refuses them at 73, each the peak of a process that takes 52 idle. The heap tests run in Node and can't see that, so `tests/server/holdings/zip.workerd.test.ts` reads a 1 GiB entry in workerd and checks its process's peak memory (apinrdw/kumora#873).

A register report's PDF is read under the same bound by a reader of its own (`pdf.ts`), checked by `tests/server/holdings/register-report-heap.test.ts`: a file takes at most 2 MiB and 100 pages, and 20,000 objects; a stream inflates to at most 1 MiB and a file's to 8 MiB, each refused before more is held; a value nests 32 deep, has 5,000 values and a word of 256 characters; a page draws at most 10,000 runs of text, 20,000 lines and 200,000 characters; a file has 16 fonts of 4,096 codes; and a table has at most 500 rows (10× AADI's 49) of texts of 512 characters. PDF.js (unpdf 2.2.3) was the alternative. In workerd 1.20261026.1 it read the real reports with 8 MiB of old space, but it takes no cap on what a stream inflates to: a 25 KB file took it past 24 MiB and a 196 KB one past 128 MiB. This reader reads them with 5 MiB, and the largest table it takes with 8. It inflates with `node:zlib`'s `maxOutputLength`, as workerd's `DecompressionStream` inflates off the heap, uncounted, whatever it is handed: a 2 MB stream took the process to 2 GB.

The daily above-5% list's PDFs (ADR 0202) are read by the same reader with caps of their own (`ABOVE_5_PDF` in `above-5-pdf.ts`), as they are larger: a file takes at most 4 MiB and 150,000 objects, and its streams inflate to at most 32 MiB in all, 1 MiB each. Its cross-reference streams, at most four, aren't counted in that: each inflates to at most 17 bytes an object, about 2.5 MiB, and is let go once read. Of a font's widths only those of the codes its map names are kept, since 3 KB could give 16 fonts 65,536 each. The largest of 697 has 2.5 MB, 104,403 objects, 40 pages and 3,103 rows. A page is read, its holders handed on and let go before the next, so what the parse holds is the day's rows, under the 8,000 the xlsx report has too. `tests/server/holdings/above-5-pdf-heap.test.ts` holds a list of 8,000 rows at the longest names, and files made to take the most memory, to the bound: on 27 Dec 2026 each fit 28 MiB, and not all 24. The 24 largest and slowest real files fit 32.

An ownership change's attachment is read by the same reader under the same bound (`src/server/ownership-changes/attachment-text.ts`), checked by `tests/server/ownership-changes/attachment-text-heap.test.ts`: over all its pages a file draws at most 15,000 runs and 120,000 characters of text, ten times the largest of 150 real attachments (1,465 runs and 11,192 characters), and is unreadable past either. A page's caps alone don't bound a file, which can draw a page's worth 100 times: 100 pages sharing one stream of 2,500 runs, an 18 KB file, took the reader to ~151 MB of heap.

Sites:

- `apps/dashboard/tests/server/holdings/bounded-heap.ts`
- `apps/dashboard/tests/server/holdings/zip.workerd.test.ts`
- `apps/dashboard/src/server/holdings/above-1.ts`
- `apps/dashboard/src/server/holdings/above-5.ts`
- `apps/dashboard/src/server/holdings/above-5-pdf.ts`
- `apps/dashboard/src/server/holdings/month-replace.ts`
- `apps/dashboard/src/server/holdings/xlsx.ts`
- `apps/dashboard/src/server/holdings/zip.ts`
- `apps/dashboard/src/server/holdings/classification.ts`
- `apps/dashboard/src/server/holdings/pdf.ts`
- `apps/dashboard/src/server/holdings/pdf-content.ts`
- `apps/dashboard/src/server/holdings/pdf-lexer.ts`
- `apps/dashboard/src/server/holdings/register-report.ts`
- `apps/dashboard/src/server/ownership-changes/attachment-text.ts`
- `apps/dashboard/src/server/ownership-changes/figures-in-text.ts`
- `apps/dashboard/tests/server/ownership-changes/figures-in-text-heap.test.ts`

Source: none
