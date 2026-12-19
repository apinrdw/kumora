---
Status: proposed
Sites: none
---

# A disclosure attachment points to its file, stored once by SHA-256

ADR 0136 stores one object per attachment path, under `disclosures/<key>/files/<path>`. On Production that left 59.9 GB of the bucket's 324 GB (18.5%) as byte-identical copies: one disclosure lists the same file under many paths (MMI-CORP 013/III/2024 lists one 1.45 MB PDF 562 times and was republished about 12 times), a republication stores its files again, and same-day re-filings under a changed number repeat them. A future reader of other disclosure kinds would parse each copy again. So each distinct file is stored once at `blobs/<sha256>`, named by the SHA-256 of its bytes, and `disclosures/<key>/files/<path>` becomes an empty pointer object whose metadata names that hash. The bucket alone still says which file each attachment is, so ArchiveDb's index stays rebuildable from it; `disclosure_attachment.object_key` names the blob. SHA-256 rather than MD5 because R2's ETag is no MD5 for a multipart upload and a content name must not collide. A blob is never deleted. A migration run of its own moves the stored attachments, a bounded step at a time, and deletes each per-path copy only after its pointer is written. The disclosure key (ADR 0136) does not change.

Considered: keeping the mapping in ArchiveDb only (the bucket could no longer be read alone), and a manifest object per disclosure (rewritten as attachments arrive, so stored objects would change).

Source: none
