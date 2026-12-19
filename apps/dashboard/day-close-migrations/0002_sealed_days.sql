-- `closed_days` names the seal, so it becomes `sealed_days`.
-- Decision: a forward migration, not an edit of 0001: a Preview may have
-- applied 0001, and Alchemy refuses edited applied migrations.
ALTER TABLE closed_days RENAME TO sealed_days;
