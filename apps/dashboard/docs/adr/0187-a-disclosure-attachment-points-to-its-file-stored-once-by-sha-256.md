---
Status: accepted
---

# A disclosure attachment points to its file, stored once by SHA-256

ADR 0136 stores one object per attachment path, under `disclosures/<key>/files/<path>`. On Production that left 59.9 GB of the bucket's 324 GB (18.5%) as byte-identical copies: one disclosure lists the same file under many paths (MMI-CORP 013/III/2024 lists one 1.45 MB PDF 562 times and was republished about 12 times), a republication stores its files again, and same-day re-filings under a changed number repeat them. A future reader of other disclosure kinds would parse each copy again. So each distinct file is stored once at `blobs/<sha256>`, named by the SHA-256 of its bytes, and `disclosures/<key>/files/<path>` becomes an empty pointer object whose metadata names that hash. The bucket alone still says which file each attachment is, so ArchiveDb's index stays rebuildable from it; `disclosure_attachment.object_key` names the blob. SHA-256 rather than MD5 because R2's ETag is no MD5 for a multipart upload and a content name must not collide. A new attachment's blob is written first and its pointer second, put only if the key is empty, so no pointer is ever without its blob; a writer refused the pointer takes the blob the existing one names. Every reader of an attachment follows its object: one with a SHA-256 in its metadata is a pointer, one without is a whole copy stored before pointers. A blob is never deleted. A migration run of its own, the attachment migration run, moves the stored attachments a bounded step at a time, taking those whose index row names no blob (the partial index of `archive-migrations/0013_disclosure_attachment_unmoved.sql`): per attachment it writes the blob, then overwrites the per-path copy with its pointer, then indexes the blob, so a run cut off between any two writes and started again loses no file and leaves no pointer without its blob. The disclosure key (ADR 0136) does not change.

Considered: keeping the mapping in ArchiveDb only (the bucket could no longer be read alone), and a manifest object per disclosure (rewritten as attachments arrive, so stored objects would change).

Sites:

- `apps/dashboard/src/server/admin/attachment-file.ts`
- `apps/dashboard/src/server/archive/bucket.ts`
- `apps/dashboard/src/server/attachment-migration/migration-run.ts`
- `apps/dashboard/src/server/disclosures/attachment-file.ts`
- `apps/dashboard/src/server/disclosures/disclosure-index.ts`
- `apps/dashboard/src/server/disclosures/key.ts`
- `apps/dashboard/src/server/disclosures/store-attachment.ts`
- `apps/dashboard/src/server/ownership-changes/parse-run.ts`
- `apps/dashboard/src/server/register-reports/parse-run.ts`

Source: apinrdw/kumora#1088
