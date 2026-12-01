# A register report's addresses are cut as its table is read

A register report's ultimate-beneficial-owner table has an address column, and some of its addresses are homes. The reader puts together the text of every other column and never that one's (`READ_COLUMNS`), so no address leaves it: not into a row, a log, a run's record or a failure's message. A failure never quotes the file either, as the other holdings parsers do, because a layout the reader doesn't know may hold an address anywhere; a defect is recorded as a fixed text for the same reason. A cell of a read column holds only text that is surely its own, as the reader knows no font's widths: text set further on than its line can reach starts a run of its own, in the column it starts in, and a report fails when a cell's text reaches over its right border, is set over other text of its line, or is spaced by the page's own spacing operators (the code review of apinrdw/kumora#835: an address moved on from a name joined it). Text printed wholly inside the name's cell, with nothing under it, is the name, whatever it says. Cutting the column in storage or on the page was the alternative, and each later reader of either would have had to cut it again. The PDFs stay in the disclosure archive as published.

Sites:

- `apps/dashboard/src/server/holdings/register-report.ts`
- `apps/dashboard/src/server/register-reports/parse-run.ts`

Source: apinrdw/kumora#835, apinrdw/kumora#848
