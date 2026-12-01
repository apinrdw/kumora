# An attachment failing for 7 days is unavailable

A disclosure day becomes complete only when none of its attachments waits (ADR 0142), so one file IDX lists but never serves would hold its day back, and every run would take that day up first and try the file again, for good. A disclosure run therefore gives up on an attachment once its failures span 7 days: the index records the instant of its first failed download (`disclosure_attachment.first_failed_at`), and a failed download at least 7 × 24 hours after that instant records the attachment unavailable (`unavailable_at`, `archive-migrations/0007_disclosure_attachment_unavailable.sql`). The span runs from the first failure to the latest, by the run's clock, however many runs fell between them; it doesn't count runs or days with a failure, and a run that never reached the file (its budget spent) adds nothing. A download that succeeds first stores the file and clears its failures, so a later outage starts a new span. An unavailable attachment no longer waits: no run tries it again, it doesn't keep a run partial, and its day may become complete. The run that records it still ends partial, since its download failed. The admin page lists unavailable attachments, newest first.

An admin can try one again from that list (`server/admin/disclosure-retry.ts`): one download, now, through the code a run uses. Stored, its failures and `unavailable_at` are cleared. Failed, whether IDX didn't serve the file or the archive bucket refused it, its last error is updated and it stays unavailable since the first time, so an old file never reads as newly lost. A refusal by the bucket is the last error here, not a storage failure of its own (ADR 0157): those columns are of the files that wait. Being unavailable to every run is also what keeps a retry apart from a run. One ArchiveDb batch reads the last run and the attachment, and the retry is refused unless no run is in progress and the index holds the path as unavailable. A run that starts later sees the file as unavailable or stored and leaves it to the retry, so the retry takes no claim and holds off no run. Two retries of one file at once are not kept apart: each may download it and write the same object.

Counting failed runs was the alternative: at one run every 15 minutes a count says little about how long IDX has been without the file, and it would be wrong for a stage where runs only start with Run now. Retrying an unavailable attachment now and then was another; runs no longer retry it (apinrdw/kumora#715), and a complete day is never listed again (ADR 0142), so nothing would take it up.

Sites:

- `apps/dashboard/src/server/admin/disclosure-retry.ts`
- `apps/dashboard/src/server/disclosures/disclosure-index.ts`
- `apps/dashboard/src/server/disclosures/disclosure-day.ts`

Source: apinrdw/kumora#715, apinrdw/kumora#719, apinrdw/kumora#859
