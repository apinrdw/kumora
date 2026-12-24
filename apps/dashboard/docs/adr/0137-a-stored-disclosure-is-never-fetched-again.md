---
Status: partly superseded by ADR-0198
---

# A stored disclosure is never fetched again

The shareholding and KSEI archives check each held file for a change and keep every version they find. A disclosure is published once, and a correction is a disclosure of its own, so the disclosure archive does the opposite: a disclosure version or attachment, once stored, is never fetched again. A disclosure run decides what to store from ArchiveDb's disclosure index alone: an attachment whose row is stored is never downloaded. That a version listed under a key and language the index holds is passed over however IDX lists it now, and never versioned, is superseded by ADR 0198: IDX re-lists disclosures, and a listing whose title or attachment paths differ is kept as a revision of its own, beside the stored ones. A stored object is never replaced either, but for one exception: the attachment migration run replaces an attachment's whole copy, stored before pointers, with its pointer once the blob holding the same bytes is written (ADR 0187). Only a run writes a version, and one run goes at a time, so that write first checks that its object is absent, and a retried step never overwrites what its first attempt wrote. An attachment has more writers, which may store one file at the same time: a run's step, a step the runtime attempts again, and an admin's retry of an unavailable attachment (ADR 0139), or two of those. So the bucket refuses every write but the first: an attachment's pointer is put only if its key is empty (`putIfAbsent`; the file itself is its blob, ADR 0187), which R2 checks and writes in one step, and a writer it refuses indexes the file its key holds. A blob is put the same way (`putBlob`). R2 can't check that when it completes a multipart upload, so a body over one part (8 MiB) is uploaded to `staging/<a random id>`, copied to its blob key by one such put, and deleted; a Worker cut off in between leaves the staged object, which nothing reads. One put takes 5 GiB at most, far more than IDX serves in the 5 minutes a download may take. The index follows the bucket: the first record of a stored file stays, and a failed download is recorded only while the file isn't stored, in a batch that also answers whether it is, so a writer that fails after another stored the file answers stored. A claim on the attachment in ArchiveDb was the alternative. It needs a column and an expiry, a claim that expires while its download still runs lets a second writer in, and it would keep only retries apart. Where the bucket holds an object the index lacks, as when a step wrote it and failed to index it, the object is the source of truth: a version is indexed with the attachments its stored reply lists, and an attachment is indexed stored with the object's size, without asking IDX again. Over ~600k files this keeps a run's requests to what the archive lacks. Each revision's reply stays as first stored (ADR 0198), with the attachments it lists.

Sites:

- `apps/dashboard/src/server/admin/attachment-file.ts`
- `apps/dashboard/src/server/archive/bucket-r2.ts`
- `apps/dashboard/src/server/archive/bucket.ts`
- `apps/dashboard/src/server/disclosures/archive-run.ts`
- `apps/dashboard/src/server/disclosures/attachment-file.ts`
- `apps/dashboard/src/server/disclosures/disclosure-index.ts`
- `apps/dashboard/src/server/disclosures/store-attachment.ts`

Source: apinrdw/kumora#715, apinrdw/kumora#716, apinrdw/kumora#854
