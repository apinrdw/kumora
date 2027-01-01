# A Release tag names the Release version on a staging commit

Every merge into `staging` deploys to Staging and is up for release once its CI and e2e pass. To release, the owner pushes a Release tag `v<version>-<YYYYMMDD>` on such a commit, then publishes a GitHub Release on that tag. The tag alone carries the Release version: no file holds it, the three product `package.json` say `0.0.0`, and `git tag --points-at <commit>` answers what shipped. Until 1 January 2027 the version also stood in those files, so each Release needed a PR that only raised it: 32 of the 180 PRs merged in 30 days. Its own e2e run had been the only one on a release's PRs together until each push to `staging` got one (apinrdw/kumora#1187), and no code read the version at run time.

The tag is kept only when it is dated today in WIB and its version is above that of every other Release tag on `main`, where the highest is Production's, or under its own commit. `main` will hold those too once the tag is released, and a typing mistake left there unreleased would otherwise become Production's version. No earlier Release may have shipped its commit: a second tag there moves `main` nowhere, so its Release would start no build. Nor may another Release tag name it, since `main` can't tell which of the two went out. Its commit must also have passed CI and e2e as a push to `staging`, which the run waits for, both at once. They start only after the merge, and by 2026-11-30 three Release tags (v0.5.4, v0.7.46, v0.7.49) sat on a commit whose CI failed or was cancelled by the next push. So CI and e2e give each push to `staging` its own concurrency group, and `release.yml` gives each tag one, since a waiting run holds its group; it judges the tag again on a fresh `main` after the wait. A `staging` commit's result comes from a full run or from an earlier pass that covers its files (ADR-0028), so it covers a release's PRs together.

A refused tag is deleted, and a run that broke without refusing it (an install, a GitHub call) deletes nothing. A Release is judged again without the date, since it may come days after its tag, and a refused Release is deleted while its tag stays and deploys nothing. The numbered Candidate tag (`v<version>-<YYYYMMDD>-<N>`, ADR-0008) added a step and named nothing new, so a new one is refused, and the 66 old ones were deleted on 2026-11-26, none carrying a Release.

Sites:

- `scripts/release-tag.mts`
- `scripts/release-ci.mts`
- `.github/workflows/ci.yml`
- `.github/workflows/e2e.yml`
- `.github/workflows/release.yml`

Source: apinrdw/kumora#1329
