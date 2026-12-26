# main and staging require every CI job

A merge-gate hook held `gh pr merge` until every check was green (ADR-0001), but it saw only `Bash`, and agents now merge with T3's `pull_request_merge`. So the ruleset "release branches require e2e-evidence" requires `static`, `unit-tests` and `fallow` beside `e2e` and `e2e-evidence`, and GitHub holds every merge and push, whatever makes it. Those three carry every job in `ci.yml`: the unit tests run split over several, whose count may change, and `unit-tests` reports for them, as `e2e` does for its own (ADR-0024). The hook is deleted. Nothing holds a merge for the Workers Builds checks any more. The three don't stop a Sync or a Release: `ci.yml` also runs on each push to `main` and `staging`, so their commits carry the results, which GitHub counts on a PR too (ADR-0024). `e2e`, required since 2026-11-28, runs on each push to `main` and `staging` too, in `e2e.yml`, where a `staging` commit may report an earlier pass instead, as its `unit-tests` may, and a Release bump PR its base commit's (ADR-0028); a Release tag on a commit without a passing one is refused (ADR-0020). A draft's skipped jobs can't stand in for them (ADR-0004). The ruleset names the three, so adding, renaming or removing such a check in `ci.yml` means editing the ruleset too: a required check that no job reports blocks every merge.

Sites:

- `.github/workflows/ci.yml`

Source: apinrdw/kumora#813
