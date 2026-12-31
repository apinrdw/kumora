# vp is the CLI; pnpm resolves underneath; turbo still runs the tasks

Contributors, agents, CI and the pre-commit hook call Vite+'s `vp` for package work: `vp install`, `vp add`, `vp exec`, `vp dlx`, `--filter` and running root scripts with `vp run`. One front door replaces switching between pnpm, oxlint, oxfmt and tsc commands. pnpm stays the package manager underneath: `vp install` forwards to the `packageManager` pnpm, so the lockfile, `pnpm-workspace.yaml`, the catalog (ADR-0015) and the build approvals are unchanged. pnpm itself is called as `vp exec pnpm`: by default a global pnpm 11 downloads the `packageManager` pnpm on any command and writes `@pnpm/exe` into the lockfile, which pnpm 12 never prunes. `pmOnFail: error` makes a pnpm of any other version stop on installs and scripts instead; a command that skips the workspace file or overrides the setting still gets past it, so `scripts/catalog-pins.repo.test.mts` rejects `@pnpm/exe` entries. Lint (`bareSpawn` in the root `vite.config.ts`) fails a literal pnpm or turbo command passed to `stdoutOf` or `ChildProcess.make` in the files of the Effect override. turbo still runs the tasks, with its GitHub Actions cache (ADR-0005), because vite-plus 1.8's own runner has no remote cache, does not reliably cache Vitest or TypeScript tasks (vite-task#929) and misses its cache at other checkout paths such as t3 worktrees (vite-plus#3374); `vp run` starts a root script with its cache off, and turbo inside it caches as before. `vite-plus` is an exact root devDependency, and each CI job is set up by one `voidzero-dev/setup-vp` step pinned to a commit, which installs the version it reads there. While each step repeated that version, no Dependabot bump of vite-plus passed until someone edited them all (apinrdw/kumora#957, #987, #1139). `scripts/vp-version.mts` fails `check:static` when a step names a version again, or runs before the checkout, where the action installs the latest vp without a word. Workers Builds installs no vp: Cloudflare's build image has none, and its own install (pnpm through Corepack at the `packageManager` version) and the Bun-run deploy script already deploy, so a build command fetching vp would add a pinned download and dashboard state for no change in what deploys. Tests stay on plain `vitest run`, since `vp test` resolves its own bundled Vitest first. ADR-0011 deferred Vite Plus because it re-aliases `vite` and adds a second task runner; neither happens here, since no `vite` alias is installed and turbo stays the one runner.

Sites:

- `.github/workflows/ci.yml`
- `.github/workflows/e2e.yml`
- `.github/workflows/idx-rule-list.yml`
- `.github/workflows/release.yml`
- `.github/workflows/teardown-preview.yml`
- `.github/workflows/unit-tests-cache.yml`
- `pnpm-workspace.yaml`
- `scripts/catalog-pins.repo.test.mts`
- `scripts/vp-version.mts`
- `vite.config.ts`

Source: apinrdw/kumora#721
