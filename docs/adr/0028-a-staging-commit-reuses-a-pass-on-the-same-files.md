# A staging commit reuses a pass on the same files

CI on a merge into `staging` repeated the tests its PR had just passed on the same files, because GitHub scopes turbo's cache by ref (ADR-0005), and a Release tag waits for that CI (ADR-0020). So on a push to `staging`, `unit-tests` takes the pass of the PR's head, the merge's second parent, when the two hold the same files and the newest PR run with a `unit-tests` job on that head passed it. Anything else runs the tests in full: files that differ, a commit that merges nothing, a job that failed, was cancelled or never ran, or a lookup that fails. Only the test step is skipped, never the job, so the required check keeps its name (ADR-0025) and the log links the run it reused. `static` and `fallow` always run, and PRs and pushes to `main` reuse nothing.

`e2e` runs on each push to `staging` too (ADR-0020), and takes a pass in two ways. The first is its PR head's, as above, but a green `e2e` there proves nothing alone, since a PR with no app code gets one without the suite: every job of that run's matrix must have passed, with no shard missing. The second is the previous `staging` commit's, the merge's first parent, when only files e2e can't see changed. e2e sees the app code, by the pattern that decides whether a PR runs it, and the lockfile, the workspace file, `.bun-version`, the root `package.json` and `e2e.yml`, which that pattern leaves out. There the green `e2e` of the push's run is enough: each one ran the suite, or goes back through such commits to a run that did. A previous commit whose run hasn't ended, or that has none, reuses nothing. Other root files, such as `turbo.json`, count as invisible, as they do on a PR. The decision is a job of its own, and the `e2e` job takes a skipped suite as reused only when that job succeeded and said so.

The trade-off: a test that passes by luck on a PR no longer gets a second run on `staging`. A PR's run also tests the PR merged into its base at that moment, not its head alone, so a pass can come from other files when the base then held something `staging` doesn't, such as a change reverted since, or a stacked PR's base before it was retargeted. Both are accepted for the 8 to 13 minutes of unit tests, and about 11 of e2e, that a merge saves.

A reused pass also leaves turbo's cache without `staging`'s entries, which every PR replays: 14 of 60 PR runs measured on 2026-12-26 replayed the dashboard suite from them in about 35 seconds instead of 8 to 13 minutes. So after a reuse, `unit-tests-cache.yml` runs the tests on `staging` anyway, required by nothing and waited for by no Release tag.

Sites:

- `scripts/suite-reuse.mts`
- `scripts/workflow-deps.repo.test.mts`
- `.github/workflows/ci.yml`
- `.github/workflows/e2e.yml`
- `.github/workflows/unit-tests-cache.yml`

Source: apinrdw/kumora#1186
