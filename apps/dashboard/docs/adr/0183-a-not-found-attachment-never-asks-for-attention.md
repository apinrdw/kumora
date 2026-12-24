# A not found attachment never asks for attention

IDX lists attachments it no longer serves. Its own StaticData path for ERAL's 2023 annual financial statement, filed 27 March 2024, answers 404, and so does the `instance.zip` beside it. Each such file waited 7 days (ADR 0139), was stuck under Needs attention from its second day, then sat there again as newly unavailable for 7 more. Neither alert asked an admin to do anything: a retry gets the same 404.

So the index keeps IDX's HTTP status for an attachment's last failed download (`disclosure_attachment.last_status`, `archive-migrations/0012_disclosure_attachment_last_status.sql`, which reads the status back from earlier rows' `IDX answered <status>` messages). It is null when that download got no answer, such as a timeout, when the archive bucket refused a retry's file (IDX served it), and once the file is stored. An attachment whose last status is 404 is not found (GLOSSARY.md): its download is never stuck, and when it becomes unavailable it is not newly unavailable, so it adds nothing to Needs attention or to the Disclosure status. A storage failure still makes it stuck (ADR 0157). It still waits, is still retried by each run for 7 days and still becomes unavailable, and the Unavailable list still shows it with its retry. The last download decides: a later 503, or a retry that gets one, makes it ask for attention again.

Making a 404 unavailable at once was the alternative. It would complete a day sooner, but a 404 IDX serves for a moment, as during a deploy of its own, would lose the file to every run, and only an admin's retry would bring it back. Matching `last_error` against the message was the other alternative. It needs no migration, but the check would break without warning if the message's words ever changed.

Sites:

- `apps/dashboard/src/server/disclosures/store-attachment.ts`
- `apps/dashboard/src/server/disclosures/disclosure-index.ts`
- `apps/dashboard/src/server/disclosures/stuck.ts`
- `apps/dashboard/src/server/disclosures/disclosure-list.ts`

Source: none
