-- No query takes it: what is stuck is judged over every waiting attachment,
-- through disclosure_attachment_waiting (src/server/disclosures/stuck.ts).
DROP INDEX disclosure_attachment_storage_failed;
