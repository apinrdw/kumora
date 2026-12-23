# Ownership changes are read by Grok and checked by rules

Ownership changes come from many companies in many layouts, some of them scanned, beyond IDX's two generators that the hand-written PDF reader covers (`src/server/holdings/pdf.ts`). So the ownership-change parse run sends each one to xAI's `grok-4.3` for its rows, as the PDF itself: every ownership-change attachment in history is a PDF, and Grok read all 32 of the probe's hand-checked filings right that way, scans included, without depending on our reader, which missed the text of one. A disclosure's main file is read first. When Grok finds no figures in it, as with a company's cover letter, its other attachments are read too.

Plain rules check every answer: shares before plus those bought, minus those sold, give or take the other transactions, equal those after; and its dates are real dates. An answer that breaks them keeps its rows, marked as not adding up and listed in the admin's coverage, because a filing itself can fail them: 3 of the probe's 32 did, through a filer's typo, more shares sold than held, or totals 218 shares apart. A reply that isn't the schema's answer is a parse failure. xAI being down, slow or refusing is not, and leaves the disclosure for the next run, the run partial.

The model and prompt together are the parser version: a new one reads every ownership change again, a bounded number a run and new disclosures first, under a daily spend cap of $3. A usual day of new filings costs ~$0.09 and the busiest seen ~$0.70, so the rest reads history, ~$80 for 10,463 filings, in about four weeks. A day past the cap waits for the next run, as xAI being down does. Only Production calls xAI, with its key from Infisical (ADR 0007); other stages and tests answer from recorded replies. Categories stay decided by rules (ADR 0194), and register reports keep their hand-written parser, which reads them well. A parser per layout was the alternative, and the layouts are too many to keep up with. Sending our reader's text, ~45% cheaper, was the other: it needs a second path for whatever the reader misses.

Sites:

- `apps/dashboard/alchemy.run.ts`
- `apps/dashboard/src/server/disclosures/disclosure-index.ts`
- `apps/dashboard/src/server/disclosures/disclosure-status.ts`
- `apps/dashboard/src/server/ownership-changes/answer.ts`
- `apps/dashboard/src/server/ownership-changes/coverage.ts`
- `apps/dashboard/src/server/ownership-changes/parse-run.ts`
- `apps/dashboard/src/server/ownership-changes/spend.ts`
- `apps/dashboard/src/server/ownership-changes/store.ts`
- `apps/dashboard/src/server/ownership-changes/version.ts`
- `apps/dashboard/src/server/ownership-changes/xai.ts`

Source: apinrdw/kumora#1102 (docs/research/xai-ownership-changes/README.md), apinrdw/kumora#1105
