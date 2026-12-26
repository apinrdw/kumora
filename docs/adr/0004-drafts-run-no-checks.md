# Drafts run no checks

A draft PR runs no CI and gets no `e2e-evidence` status; marking it ready for review runs both on the head it has when it leaves draft. A job skipped by its `if` reports skipped, which a required check accepts. A draft can't merge, but the skipped result stays on its head once it is ready. Under the job's own name it would stand in for the real `e2e`, which isn't created until its suite ends, and `gh pr checks` would list it instead of a real job that started earlier, as it did for `fallow` on apinrdw/kumora#809. So each required job, `e2e` and `ci.yml`'s `static`, `unit-tests` and `fallow`, has an expression for a name, which GitHub shows unevaluated when it skips the job, and which gives the job's own name otherwise.

Sites:

- `.github/workflows/ci.yml`
- `.github/workflows/e2e-evidence.yml`
- `.github/workflows/e2e.yml`

Source: none
