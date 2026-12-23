# Ownership changes are read by rules, other layouts by Workers AI

Ownership changes come from many companies in many layouts, but nearly all of them in two machine-made forms: KSEI's AKSes form, which a holder files from December 2025 on, and IDX's e-reporting form, which a company filed until then. So the ownership-change parse run reads each file's text, as our PDF reader finds it (`src/server/holdings/pdf.ts`), by plain rules for those two forms, English copies skipped: a rule reader of this kind drafted 30 of the probe's 32 hand-checked answers, and ours reads all 28 forms among them right. A file with text in another layout goes to Workers AI's `@cf/openai/gpt-oss-120b` as that text, with the probe's prompt, one sentence asking for dates as YYYY-MM-DD, and a strict JSON schema: it was the best of five Workers AI models on the same 32 filings, 29 right, at ~$0.0012 a filing. A file with no text, a scan, is not read: Workers AI's text models can't see it, and its image input read a scan only in part. A disclosure's main file is read first. When it holds no figures, as with a company's cover letter, its other attachments are read too, and a change none of whose files gave figures fails, naming its scans.

Plain rules check every answer, the forms' and Workers AI's alike: shares before plus those bought, minus those sold, give or take the other transactions, equal those after; and its dates are real dates. An answer that breaks them keeps its rows, marked as not adding up and listed in the admin's coverage, because a filing itself can fail them: 3 of the probe's 32 did, through a filer's typo, more shares sold than held, or totals 218 shares apart. A Workers AI reply that isn't the schema's answer is a parse failure. Workers AI being down, slow or refusing is not, and leaves the disclosure for the next run, the run partial.

The rules' version, the model and the prompt's version together are the parser version: a new one reads every ownership change again, a bounded number a run and new disclosures first. Workers AI's answers are counted from their neurons at $0.011 for 1,000 (from their tokens at the model's price when a reply names no neurons), in ArchiveDb's `ai_spend` (`archive-migrations/0026_xai_spend.sql`, renamed by `0027_ai_spend.sql`), against a daily cap of $3; past it only a change for Workers AI waits for the next day, and the rules read on. Only Production binds Workers AI, through the dashboard's AI binding; other stages read the forms by rules and leave the rest waiting, which never reads as Workers AI refusing, and tests answer from the probe's recorded replies. Categories stay decided by rules (ADR 0194), and register reports keep their hand-written parser. xAI's `grok-4.3`, sent the PDF itself, was the first decision: it read all 32 right, scans included, but its API is paid from credits apart from any plan, where Workers AI bills Kumora's own Cloudflare account and its free daily neurons cover ~90 filings. A parser per layout was the other alternative, and the layouts beyond the two forms are too many to keep up with.

Sites:

- `apps/dashboard/alchemy.run.ts`
- `apps/dashboard/src/server/disclosures/disclosure-index.ts`
- `apps/dashboard/src/server/disclosures/disclosure-status.ts`
- `apps/dashboard/src/server/ownership-changes/answer.ts`
- `apps/dashboard/src/server/ownership-changes/coverage.ts`
- `apps/dashboard/src/server/ownership-changes/forms.ts`
- `apps/dashboard/src/server/ownership-changes/parse-run.ts`
- `apps/dashboard/src/server/ownership-changes/spend.ts`
- `apps/dashboard/src/server/ownership-changes/store.ts`
- `apps/dashboard/src/server/ownership-changes/version.ts`
- `apps/dashboard/src/server/ownership-changes/workers-ai.ts`
- `packages/deploy/src/target.ts`

Source: apinrdw/kumora#1102 (docs/research/xai-ownership-changes/README.md, "Workers AI instead of xAI"), apinrdw/kumora#1105, apinrdw/kumora#1130
