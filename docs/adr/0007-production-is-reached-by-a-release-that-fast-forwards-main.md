# Production is reached by a Release that fast-forwards main

Publishing a GitHub Release, not pushing a tag, is what releases: the owner pushes a Release tag, `release.yml` judges it, and publishing a Release on it makes the release run fast-forward `main`. No PR reaches Production, because a merge commit on `main` would stop the fast-forward. For the same reason `staging` must contain all of `main`: a Sync PR (`main` into `staging`) moves only commits whose own PRs already passed the `e2e-evidence` gate.

Moving `main` only starts the deploy: each app's Builds connection then builds it. So the Release's run waits for both builds and is green once they pass. Before that, each release session polled the builds in its own loop or reported the Release without looking (v0.7.75, v0.7.80), and v0.7.79's dashboard build failed a minute after its run went green. A build that fails or never starts turns the run red and deletes nothing, since `main` has moved.

The run reads the builds from their check runs on GitHub, which name no branch. After a failed build, a rerun would therefore take the passed build of a Preview pushed at the same commit for Production's. That is accepted: telling them apart needs a Cloudflare user token in the Release run, or a page in each app that names the commit it runs.

Sites:

- `.github/workflows/release.yml`
- `.github/workflows/e2e-evidence.yml`
- `.github/workflows/sync-staging.yml`
- `scripts/production-builds.mts`

Source: none
