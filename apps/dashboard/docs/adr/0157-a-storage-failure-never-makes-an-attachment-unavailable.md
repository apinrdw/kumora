# A storage failure never makes an attachment unavailable

A file IDX serves and the archive bucket refuses used to leave no trace: its `files:` step failed, the run named it on its record, and it waited without limit. The index now records when storing a waiting attachment first failed and its last failure's message (`disclosure_attachment.storage_first_failed_at` and `storage_error`, `archive-migrations/0009_disclosure_attachment_storage_failure.sql`, whose comment still names this ADR 0150, its number until another branch landed that one). They are apart from `first_failed_at` and `last_error`, which are of its downloads: giving up after 7 days (ADR 0139) is for a file IDX doesn't serve, while the dashboard's own storage is ours to repair, so runs keep trying, and the file can be stuck but never unavailable for it. An attachment may have failed both ways; neither failure changes the other's columns, and storing the file clears both. An admin's retry of a file that is unavailable already records the bucket's refusal as its last error (ADR 0139): no run waits to store it.

What keeps an attachment from being stored can end its step, and a failed step tells the run one message and not which attachment it was for. So a refusal by the bucket is recorded inside the step, with its own message, on each attempt. An attempt that stores the file clears it, but a retry whose download then fails leaves it: storing the file did fail. After a `files:<n>` step fails past its retries, a `not-stored:<n>` step of the run records the step's message on each attachment of it that still waits with no failure of either kind: one the step never reached, or that failed for another reason, as by ArchiveDb failing. A download that failed in the same step has its own failure, so it gets no storage failure with it. Both writes keep the first instant, so a step the runtime runs again changes nothing but the message.

The alternative was to record only after the step, on all of it that still waits. That would call a download that failed in the step a storage failure, with nothing to tell the two apart once the step's own state is gone.

Sites:

- `apps/dashboard/src/server/disclosures/archive-run.ts`
- `apps/dashboard/src/server/disclosures/disclosure-index.ts`

Source: apinrdw/kumora#854, apinrdw/kumora#860
