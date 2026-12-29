# Production is reached by a Release that fast-forwards main

Publishing a GitHub Release, not pushing a tag, is what releases: the owner pushes a Release tag, `release.yml` judges it, and publishing a Release on it makes the release run fast-forward `main`. No PR reaches Production, because a merge commit on `main` would stop the fast-forward. For the same reason `staging` must contain all of `main`: a Sync PR (`main` into `staging`) moves only commits whose own PRs already passed the `e2e-evidence` gate.

Moving `main` only starts the deploy: each app's Builds connection then builds it. So the Release's run waits for both builds, and it is green only when Production runs the Release. Before that, each release session polled the builds in its own loop or reported the Release without looking (v0.7.75, v0.7.80), and v0.7.79's dashboard build failed a minute after its run went green. A build that fails, or that never starts because the connection's watch paths missed the change, turns the run red and deletes nothing, since `main` has moved. Retrying the build and rerunning the run turns it green.

Sites:

- `.github/workflows/release.yml`
- `.github/workflows/e2e-evidence.yml`
- `.github/workflows/sync-staging.yml`
- `scripts/production-builds.mts`

Source: none
