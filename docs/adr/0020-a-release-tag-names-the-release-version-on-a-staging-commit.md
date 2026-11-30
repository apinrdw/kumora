# A Release tag names the Release version on a staging commit

Every merge into `staging` deploys to Staging, so a `staging` merge is up for release once its CI passes, if its files equal its PR head's; the numbered Candidate tag (`v<version>-<YYYYMMDD>-<N>`, ADR-0008) added a step and named nothing new. It is retired: `release.yml` now refuses a new `-<N>` tag, and the 66 old ones were deleted on 2026-11-26, none carrying a Release. To release, the owner bumps the Release version, `version` in the root, `apps/dashboard` and `apps/web` `package.json`, on `staging`, pushes a Release tag `v<version>-<YYYYMMDD>` on a `staging` commit, then publishes a GitHub Release on that tag. The tag is kept only when its version equals the Release version at its commit, is above Production's (the highest Release tag on `main`), and is dated today in WIB. Its commit must also have passed CI as a push to `staging`, which the run waits for: that CI starts only after the merge, the branch rules then required only `e2e` and `e2e-evidence`, and by 2026-11-30 three Release tags (v0.5.4, v0.7.46, v0.7.49) sat on a commit whose CI failed or was cancelled by the next push. So CI gives each push its own concurrency group, and `release.yml` gives each tag one, since a run waiting for CI holds its group; it judges the tag again on a fresh `main` after the wait. Its files must also equal its PR head's (the merge's second parent), where `e2e` ran: `main` requires `e2e`, no run reports it on a `staging` merge commit, and a merge made after `staging` moved holds files no run saw together. A refused tag is deleted, and a run that broke without refusing it (an install, a GitHub call) deletes nothing. A Release is judged again without the date, since it may come days after its tag, and a refused Release is deleted while its tag stays and deploys nothing. Tying the tag to `package.json` makes the shipped version readable in the code, and a CI check keeps the three files equal so a missed file fails on its PR, not at release.

Sites:

- `scripts/release-tag.mts`
- `scripts/release-ci.mts`
- `.github/workflows/ci.yml`
- `.github/workflows/release.yml`

Source: none
