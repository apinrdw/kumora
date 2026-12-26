# Turbo replays tasks from the GitHub Actions cache

CI's turbo replays tasks from the GitHub Actions cache. It needs no secret, and GitHub scopes cache entries by ref, so a PR reads its base's entries, `staging`'s, and its own, while `staging` never replays a PR's. The cache action is pinned to a commit (v2.5.2) because it holds the runner's cache token, and every job that uses it pins the same commit.

Sites:

- `.github/workflows/ci.yml`
- `.github/workflows/unit-tests-cache.yml`

Source: none
