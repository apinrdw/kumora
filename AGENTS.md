## Agent skills

### Issue tracker

Issues live in GitHub Issues for `apinrdw/kumora`, operated via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Multi-context: root `GLOSSARY-MAP.md` indexes one `GLOSSARY.md` per pnpm workspace (`apps/*`, `packages/*`). See `docs/agents/domain.md`.

### Decisions

A decision whose undoing reaches beyond its line is an ADR in a `docs/adr/` directory, with a two-line `Decision:` pointer at each line that enacts it. Any other choice gets a plain why-comment, or nothing. Before changing a file, read its `Decision:` pointers and the ADRs they name. Write an ADR and its pointers with the code, without asking. `/no-comments` and `/deslop` keep every pointer. The bar, where an ADR lives, the pointer's shape and how to change a decision are in **Decisions are ADRs** in `docs/agents/domain.md`.

### Deploys

Alchemy deploys `apps/web` and `apps/dashboard` through Workers Builds: `main` to production, `staging` to staging, every other branch to its own preview stage. `staging` is the default branch: a PR targets it, and only a Hotfix targets `main`. When the owner asks for a Release, follow "To release" under "Staging as the release gate" in `docs/runbooks/deploy.md`. Each app's stack is its `alchemy.run.ts`; the stage logic, Worker names, deploy script and the terms are in `packages/deploy` (see its `GLOSSARY.md`). Secrets come from the Infisical project `kumora`. `vp run dev` runs both apps fully locally with `bun alchemy dev`. The human steps are in `docs/runbooks/deploy.md`.

### Production data

Before reading a deployed stage's data (its recorded days, D1 rows, R2 files or Workers Logs, for a measurement, a research ticket or a parser's sample), read `docs/agents/production-reads.md`: it has the commands, and names the session cookie to ask the owner for.

### Relay extension

A PR that changes `apps/extension` bumps `version` in its `package.json`, so the owner sees at a glance which unpacked build is newer (each build also names its commit, ADR 0033 in `docs/adr/`); `scripts/check-extension-version.mts` fails it otherwise.

### Toolchain CLI

`vp` (Vite+) is the CLI for package work, and pnpm resolves packages underneath it (`docs/adr/0021-vp-is-the-cli-pnpm-resolves-underneath-turbo-still-runs-the-tasks.md`): `vp install`, `vp add`, `vp exec`, `vp dlx`, and `vp run <script>` for a root `package.json` script (`vp run check`, `vp run dev`). Bare `vp dev`, `vp build` and `vp test` are Vite+'s own commands, not the repo's scripts. Call pnpm and turbo themselves as `vp exec pnpm` and `vp exec turbo`: a global pnpm of another version, which a bare turbo also spawns, stops with a version error (`pmOnFail` in `pnpm-workspace.yaml`). The lockfile, `pnpm-workspace.yaml` and the catalog stay pnpm's, and turbo still runs the tasks.

### Effect and Alchemy sources

The installed packages carry their own source, at the versions the `pnpm-workspace.yaml` catalog pins. In a fresh worktree, run `vp install` first.

- **Effect:** read `node_modules/effect/AGENTS.md` before writing Effect code. It links into `ai-docs/` beside it, and the source is `node_modules/effect/src`.
- **Alchemy:** for resources and props, read `apps/dashboard/node_modules/@alchemy.run/cloudflare/src` and `apps/dashboard/node_modules/alchemy/src`. Its other packages, `sql` and `cloudflare-runtime` among them, are at `node_modules/.pnpm/node_modules/@alchemy.run/<package>/src`.
- **Searching:** give `rg` one of these paths. It skips `node_modules` otherwise.
- **Never edit an installed file.** It is a hard link into the pnpm store, so the edit reaches every worktree on the machine.
- **What npm leaves out** (Effect's long guides, migration docs and tests; Alchemy's website, examples and tests): clone the pinned tag into your scratch folder, never the checkout: `git clone --depth 1 --branch effect@<version> https://github.com/Effect-TS/effect.git`, or `--branch v<version> https://github.com/alchemy-run/alchemy.git`.
- After any filtered `vp add --filter <pkg>`, run a full `vp install`: a filtered add links only that package and the root, which leaves the other workspaces unresolved.

### ui-sdk

`@ui-sdk/core` sits in `packages/ui`, whose `src/styles/globals.css` loads its styles once, in the `ui-sdk` and `components` layers. `@ui-sdk/react` sits in `apps/dashboard` and `apps/extension`; add both to another workspace when it first imports them, since fallow rejects an unused dependency. Before using ui-sdk, read the installed version's own skill, `apps/dashboard/node_modules/@ui-sdk/core/skills/ui-sdk/SKILL.md` (a `ui-sdk` skill from a home folder may be for another version), and `apps/dashboard/node_modules/@ui-sdk/react/docs/llms.txt`. To build a new component, also search `apps/dashboard/node_modules/@ui-sdk/react/docs/core.md` by heading, and read `rendering.md` next to it.

### Briefing a subagent

Before writing an `Agent` prompt for an implementer or reviewer, read `docs/agents/subagent-brief.md`.

### Finishing a spec

When `/mattpocock-skills:implement-spec` completes, and before you review its integration branch or fix a review's findings, read `docs/agents/finishing-a-spec.md` in full. The spec's PR stays a draft until a review round there is clean.

### Oracle tests

The oracle rules are in `packages/relay/AGENTS.md`, for every package. Read it in full before you work in `packages/relay`, before you create, change, run or review a `*.oracle.ts` or code one owns, and before you look for or start an oracle in any other package. Never adopt or change a law without the owner's approval, and never weaken or skip an oracle.

### Workspace setup notes

Before running, testing or deploying a workspace, read its file in `docs/agents/workspaces/` (`dashboard`, `web`, `extension`, `e2e`, `deploy`): the traps its own files don't tell. A change under `packages/` touches every app that depends on it.

### Turborepo

Before changing `turbo.json` or a turbo command, read `docs/README.md` in the installed `turbo` package (`node -p "require.resolve('turbo/package.json')"`), then the relevant `docs/` pages. They match the installed version.

### Pull requests

Before writing a PR body (opening a PR or rewriting one), invoke the `/mattpocock-skills:pr` skill and follow its template. Keep the attribution line your harness requires at the end.

List each ADR the PR adds, edits or supersedes, by title and path, under a `Decisions` heading in the PR body. Leave the heading out when there are none.

Outside a spec run, a change to `.github/`, `.githooks/`, `.claude/hooks/` or `scripts/` gets one `/mattpocock-skills:code-review` pass before handback.

A PR that touches `apps/{web,dashboard,extension,e2e}` or `packages/` needs two checks beside `ci.yml`'s jobs: `e2e`, which runs the whole Playwright suite (a Release bump may take its base's result), and its `e2e-evidence` status. After opening one, run `vp run e2e:evidence <spec...>` naming the specs that show the change, which records and posts their video. When a few tests of a long spec show it, add `-g "<title>"` to record those alone; the title must match a test in every spec the PR changed. Run it again after every later push to the PR; in a spec run, only when **Order** in `docs/agents/finishing-a-spec.md` says. When nothing visible changed, open the PR as a draft instead, add the `no-e2e-evidence` label, then mark it ready: a ready PR without the label goes red at once. Rules: `docs/agents/workspaces/e2e.md`.

### Merging a PR

Before handback, rate the human review each PR you opened needs. Under the PR body's `Merge Danger` heading, beside its `Door`, add `**Human review:** <low, medium or high>` with a one-line reason. Rate both again after a push that changes either.

- **Low:** docs, tests, copy, or a refactor that keeps behaviour.
- **Medium:** a behaviour change the PR's checks cover.
- **High:** sign-in, permissions, secrets, spend or what a page may reveal; stored or production data; deploy stacks, CI, hooks or these agent rules; an oracle's laws; or a review finding left open.
- **Two-way door:** reverting the PR and redeploying puts everything back. A D1 migration, deleted or rewritten stored data, a replaced cloud resource or a change to an outside service is a one-way door.

When unsure, take the higher rating and the one-way door.

A low or medium two-way door into `staging` needs no human review: once its required checks pass on the current `HEAD`, and a spec's review is clean, merge it with a merge commit and without asking, then report it. A high rating, a one-way door or a PR into `main` waits for the owner's approval: hand it back naming what to look at.

Before the merge, give an issue of its own to each criterion that only somebody looking later can prove (the next Release's timings, a trading day's figures), saying when they can. The merge closes the ticket, and nobody returned to #1184 for the release timings it still owed.

## Asking the user

- Always ask through the harness's selection prompt (such as `AskUserQuestion`) when it has one. This overrides any skill's own question format: a skill like `grilling` that prescribes numbered rounds in chat still asks each round through the selection prompt.
- When you have a preference, mark that option as recommended and list it first.
- Batch every question that can be answered now into one prompt, up to the tool's limit. Use multi-select when choices are not exclusive. A question that depends on an open answer waits for the next round.
- Without a selection tool, ask as a numbered list, recommended option first and marked, ending with "or reply with your own answer".
- In an unattended run, do not ask. Take the recommended option, keep working, and state the assumption in the final message.

## Linting and formatting

Oxlint and Oxfmt through `vp lint` and `vp fmt`, configured once in the `lint` and `fmt` blocks of the root `vite.config.ts`. Plain `oxlint` and `oxfmt` don't read that file, so always call them through `vp`. Run from the repo root.

- Types are checked by tsrs, not `tsc` (`docs/adr/0023-types-are-checked-by-tsrs-through-vp-check-with-type-aware-lint-on.md`). `vp check` runs format, lint and types together, as CI's root `vp-check` task does.
- After making code changes, run `vp lint --fix`, then `vp fmt`. `--fix` applies only safe fixes; do not add `--fix-suggestions` or `--fix-dangerously`.
- Before finishing, run `vp lint --deny-warnings --format=agent` and `vp fmt --check`. Both must exit 0; warnings count as failures. `.githooks/pre-commit` runs before each commit.
- `vp` applies only the root config, and both tools ignore generated files (`routeTree.gen.ts`). `vp fmt` formats every file type it supports, Markdown, JSON and YAML included; `fmt.ignorePatterns` keeps machine-written files out. Do not add inline ignore comments to silence a rule; fix the code or raise it.

<!-- Written by hand. `fallow agent install` would put its long block back between these markers. -->
<!-- fallow:setup-hooks:start -->

## Fallow checks

Fallow audits the changed code before each `git commit` and `git push`, and a `fail` verdict blocks the command. Only findings your change introduces count (`introduced: true`). In Claude Code, `.claude/hooks/fallow-gate.sh` runs the audit. No other harness has a hook here, so run it yourself before each commit and push: `vp exec fallow audit --format json --quiet --explain --gate-marker agent`. On `fail`, fix the findings and try again. A JSON runtime error (`{ "error": true, ... }`) doesn't block.

Call fallow as `vp exec fallow`, the pinned version; its config is `.fallowrc.jsonc`. Before you delete something "unused", run `vp exec fallow dead-code` with `--trace <file>:<export>`, `--trace-file <path>` or `--trace-dependency <name>`. Before a PR, run `vp exec fallow audit --base origin/staging`. `vp exec fallow --help` opens with the command for each other task.

<!-- fallow:setup-hooks:end -->
