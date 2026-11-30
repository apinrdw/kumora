# Drafts run no checks

A draft PR runs no CI and gets no `e2e-evidence` status; marking it ready for review runs both on the head it has when it leaves draft. A job skipped by its `if` reports skipped, which a required check accepts. A draft can't merge, but the skipped result stays on its head once it is ready, and the real `e2e` isn't created until its suite ends. So on a draft the required `e2e` job is named `e2e (draft)`.

Sites:

- `.github/workflows/ci.yml`
- `.github/workflows/e2e-evidence.yml`
- `.github/workflows/e2e.yml`

Source: none
