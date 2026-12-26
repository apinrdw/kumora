# A staging commit or a Release bump reuses an earlier pass

A merge into `staging` repeated the `unit-tests` its PR had just passed on the same files, because GitHub scopes turbo's cache by ref (ADR-0005), and a Release tag waits for the merge's checks (ADR-0020). So each of `unit-tests` and `e2e` takes an earlier pass where its files give the suite nothing new to test: a `staging` commit takes its PR head's, when the two hold the same files, or the previous `staging` commit's, when only files the suite can't see changed; a Release bump PR waits for the `staging` commit it sits on and takes that commit's. Anything unknown runs the suite: a lookup that fails, a result that is missing or not a pass.

A PR's green check alone proves too little. It can come from a run that skipped the suite, and a PR's run tests GitHub's merge of the PR into its base, which may have held a change reverted since or been another branch. So the run must show that the suite ran and that its test merge had the head's own files, which each run records as a step; without that record nothing is reused.

The trade-off: a test that passes by luck on a PR no longer gets a second run on `staging`. That is accepted for the time a merge saves: 8 to 13 minutes of unit tests and about 11 of e2e when this was decided, about 4 and 7 since both were split further (apinrdw/kumora#1185). A reused pass also leaves turbo's cache without the `staging` entries every PR replays, so `unit-tests-cache.yml` runs the unit tests there afterwards, and nothing waits for it.

Sites:

- `scripts/suite-reuse.mts`
- `scripts/release-tag.mts`
- `scripts/workflow-deps.repo.test.mts`
- `.github/workflows/ci.yml`
- `.github/workflows/e2e.yml`
- `.github/workflows/unit-tests-cache.yml`

Source: apinrdw/kumora#1184
