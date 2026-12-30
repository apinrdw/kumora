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

A PR that changes `apps/extension` bumps `version` in its `package.json`, the owner's only way to tell unpacked builds apart; `scripts/check-extension-version.mts` fails it otherwise.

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

`@ui-sdk/core` sits in `packages/ui`, whose `src/styles/globals.css` loads its styles once, in the `ui-sdk` and `components` layers. `@ui-sdk/react` sits in `apps/dashboard` and `apps/extension`; add both to another workspace when it first imports them, since fallow rejects an unused dependency. Before using ui-sdk, follow the `ui-sdk` skill if it's installed, and read `apps/dashboard/node_modules/@ui-sdk/react/docs/llms.txt`. To build a new component, also search `apps/dashboard/node_modules/@ui-sdk/react/docs/core.md` by heading, and read `rendering.md` next to it.

### Briefing a subagent

Before writing an `Agent` prompt for an implementer or reviewer, read `docs/agents/subagent-brief.md`.

### Finishing a spec

When `/mattpocock-skills:implement-spec` completes, review its integration branch in rounds until one is clean, before marking its PR ready. `origin/staging` below is the PR's base; a Hotfix uses `origin/main`.

- **Clean** is all of these on the current `HEAD`: a Codex review (the Codex plugin's `codex-companion.mjs review --wait --base origin/staging`) and a standards review (a fresh subagent, briefed by **A standards review** in `docs/agents/subagent-brief.md`) have no finding that opens a round; `vp exec fallow audit --base origin/staging` exits 0; and `vp run check` exits 0.
- **Order:** both reviews run first. Fallow, `vp run check` and the evidence wait for a commit both reviews passed, since any fix makes their result stale. A code fix they force opens a round.
- **A wording finding opens no round.** It asks only for a change to a comment, a glossary entry, an ADR's text or a pointer. Fix a round's wording findings in one batch and find each one's fix in `git diff <reviewed commit>`; the round's reviews then stand for the new commit. Every other finding opens a round: a wrong result, a broken rule about code, or false text a member sees.
- **Workers Builds:** both `Workers Builds: …` rows of `gh pr checks <n>` pass on the pushed `HEAD` before the PR is marked ready. They build drafts too, and no ruleset requires them, so a red one blocks no merge.
- **Fallow:** fix the findings the PR introduced and report the inherited ones.
- **Triage:** a finding that turns on a product or security trade-off is the owner's call, so ask. Fix everything else.
- **Fix:** one fresh subagent per round, which runs the tests of what it changed and leaves the full check to **Order**. Each finding that opens a round gets a check that goes red on it, committed and pushed before the commit that turns it green.
- **An open concern:** each "not covered", "not changed" or defect left alone in an implementer's or a fixer's report, an older one or a flaky test too, is a finding of the next round. Fix it, reject it with a measured reason in the spec's shared notes, or, if the spec didn't cause it, file it as an issue before the PR is marked ready: spec #1210's notes held eight older defects, and one became an issue.
- **Second finding on the same path:** restructure that path so the whole class is gone, not the reported case alone. For a matching or allocation rule, or a surface that answers input, first write a seeded test that generates whole histories and holds them to a plain statement of the rule: specs #1171 and #1210 took five and three rounds of single cases before one did.
- **Stacked on another spec's branch:** merge it once to unblock tickets, then again only when its own review is clean.

### Workspace setup notes

Before running, testing or deploying a workspace, read its file in `docs/agents/workspaces/` (`dashboard`, `web`, `extension`, `e2e`, `deploy`): the traps its own files don't tell. A change under `packages/` touches every app that depends on it.

### Turborepo

Before changing `turbo.json` or a turbo command, read `docs/README.md` in the installed `turbo` package (`node -p "require.resolve('turbo/package.json')"`), then the relevant `docs/` pages. They match the installed version.

### Pull requests

Before writing a PR body (opening a PR or rewriting one), invoke the `/mattpocock-skills:pr` skill and follow its template. Keep the attribution line your harness requires at the end.

List each ADR the PR adds, edits or supersedes, by title and path, under a `Decisions` heading in the PR body. Leave the heading out when there are none.

Outside a spec run, a change to `.github/`, `.githooks/`, `.claude/hooks/` or `scripts/` gets one `/mattpocock-skills:code-review` pass before handback.

A PR that touches `apps/{web,dashboard,extension,e2e}` or `packages/` needs two checks beside `ci.yml`'s jobs: `e2e`, which runs the whole Playwright suite (a Release bump may take its base's result), and its `e2e-evidence` status. After opening one, run `vp run e2e:evidence <spec...>` naming the specs that show the change, which records and posts their video. When a few tests of a long spec show it, add `-g "<title>"` to record those alone; the title must match a test in every spec the PR changed. Run it again after every later push to the PR; in a spec run, only when **Order** says. When nothing visible changed, open the PR as a draft instead, add the `no-e2e-evidence` label, then mark it ready: a ready PR without the label goes red at once. Rules: `docs/agents/workspaces/e2e.md`.

### Merging a PR

Before handback, rate the human review each PR you opened needs. Under the PR body's `Merge Danger` heading, beside its `Door`, add `**Human review:** <low, medium or high>` with a one-line reason. Rate both again after a push that changes either.

- **Low:** docs, tests, copy, or a refactor that keeps behaviour.
- **Medium:** a behaviour change the PR's checks cover.
- **High:** sign-in, permissions, secrets, spend or what a page may reveal; stored or production data; deploy stacks, CI, hooks or these agent rules; an oracle's laws; or a review finding left open.
- **Two-way door:** reverting the PR and redeploying puts everything back. A D1 migration, deleted or rewritten stored data, a replaced cloud resource or a change to an outside service is a one-way door.

When unsure, take the higher rating and the one-way door.

A low or medium two-way door into `staging` needs no human review: once its required checks pass on the current `HEAD`, and a spec's review is clean, merge it with a merge commit and without asking, then report it. A high rating, a one-way door or a PR into `main` waits for the owner's approval: hand it back naming what to look at.

Before the merge, give an issue of its own to each criterion that only somebody looking later can prove (the next Release's timings, a trading day's figures), saying when they can. The merge closes the ticket, and nobody returned to #1184 for the release timings it still owed.

<!-- BEGIN @tanstack/oracles (template 4) -->

## Oracle tests

This repository tests its design with `@tanstack/oracles`. An oracle
captures the code's design as laws and enforces them against an independent
model. Work oracle first, production second.

**Who owns what.** The laws belong to the people who maintain this
repository: what the code promises, the authority for each promise, and its
limits. Propose a law, but do not adopt or change one without their
approval. The production code that the oracles own is yours. Whenever you
change it, do a good job, not a minimal or lazy one: the fast, small,
elegant version, as an optimizing compiler for the oracle would write it.
Anything that keeps every oracle passing is allowed, so a big refactor is
fine when it makes the code better; the oracle is the review. Keep it in
proportion to the task: improve the code the work touches, and when you see
a larger win elsewhere, offer it instead of turning the task into a long
optimization project.

**How the work goes.**

- **Probe first.** Before you propose anything, call the real code with
  small scripts and show what they print. Every law and every finding comes
  with a probe that can be rerun.
- **Propose the laws, then build only the approved ones.** Each law is a
  "For every …" sentence with where its promise is written: the docs, a
  test, or a maintainer's decision. A question nobody has decided is fine:
  state it as a limit.
- **Red first, like TDD, but the oracle goes red.** A bug becomes a law and
  a history that fail on the unchanged code. Then fix production at once,
  and show the run going green.
- **Never weaken or quarantine an oracle:** no skip, no `test.fails`, no
  loosened expectation, no switch that turns a check off.
- **Build the strongest model the laws need.** Compare every observable
  result they speak about. The model states the rule a user relies on,
  never the code's algorithm, even when the docs describe that algorithm.
  Give each law a calibration: a wrong answer the check must reject.
- **Run the oracles only through the gap check, never Vitest alone.** It
  prints each test file's result first, then each gap as it is judged, and
  ends with one `oracle-gaps: done` line. A run
  can take minutes: start it in the background with output to a log at a
  path of its own (never a fixed path under `/tmp`), and read the new lines
  every few seconds, acting on a failure first. Stop a
  run only by the process ID you recorded, never by name.
- **Green is not done.** A gap is a change to the owned code that no law
  notices. There are no equivalent mutants: never call one equivalent.
  Widen the histories or the check until the oracle sees it, and keep going
  until a bug or a design question turns up.
- **Report classes of bugs:** the rule broken, and the measured share of
  generated inputs that break it. Never call one minor.

**Skills.**

- To explore an area of the code (or the whole repository), find where an
  oracle would help, or propose a new one, read
  `packages/relay/node_modules/@tanstack/oracles/skills/oracles-explore/SKILL.md` in full
  and follow it.
- Before you create or change an oracle, or change production code that an
  oracle owns, read `packages/relay/node_modules/@tanstack/oracles/skills/oracles-design/SKILL.md`
  in full and follow it.
- Before you review oracle work, read
  `packages/relay/node_modules/@tanstack/oracles/skills/oracles-review/SKILL.md` in full.
- Before you act on review findings, read
  `packages/relay/node_modules/@tanstack/oracles/skills/oracles-evaluate-review/SKILL.md` in
  full.
- Lint: not available here (the oracles lint plugin needs ESLint 9 with
  typescript-eslint, which does not support TypeScript 7 yet).
- Typecheck each oracle file after you edit it (Vitest strips types without
  checking them).
- Oracle files: `packages/*/tests/**/*.oracle.ts`. Gap check, from the
  package's directory: `vp exec oracle-gaps --package . --source src/<file>.ts --config vitest.oracle.config.ts --seed <n>`.

<!-- END @tanstack/oracles -->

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
- `vp` applies only the root config, and both tools ignore generated files (`routeTree.gen.ts`). `vp fmt` formats every file type it supports, Markdown, JSON and YAML included; `fmt.ignorePatterns` keeps machine-written files out, and a `prettier-ignore` range keeps fallow's managed block below as fallow writes it. Do not add inline ignore comments to silence a rule; fix the code or raise it.

---

<!-- prettier-ignore-start -->
<!-- fallow:setup-hooks:start -->
## Fallow checks

Use fallow for code-quality, cleanup, and setup tasks in this repository. Fallow checks the changed code before each `git commit` and `git push`. In Claude Code and Codex, a PreToolUse hook from `fallow agent install` runs this check and blocks the command when the verdict is `fail`. Other agents run the check themselves: `fallow audit --format json --quiet --explain --gate-marker agent`. If the verdict is `fail`, fix the reported findings before you try again. A JSON runtime error such as `{ "error": true, ... }` does not block.

Audit defaults to `gate=new-only`: only findings introduced by the current changeset affect the verdict. Inherited findings on touched files are reported under `attribution` and annotated with `introduced: false`, but do not block the commit. Set `[audit] gate = "all"` in `fallow.toml` to gate every finding in changed files.

For non-skill agents, treat the task map below as the local onboarding source: run the listed fallow command before destructive edits, before commits, and before pull request handoff.

## Fallow task map

| When the agent is about to... | Run |
|---|---|
| delete an "unused" export or file | `fallow dead-code --trace <file>:<export>` |
| prove a TypeScript symbol's exact consumers before refactoring | `fallow dead-code --type-aware --symbol-impact <file>:<export-or-class.method>` |
| find how one module reaches another | `fallow trace --path <from> <to>` (Reports `reachable: false` instead of failing when no import path exists; type-only hops are reported, not skipped.) |
| delete an "unused" dependency | `fallow dead-code --trace-dependency <name>` |
| migrate a dependency | `fallow trace --dependency <name> --sites` (Counts each imported name, follows one hop through project wrappers, and counts each use that it cannot resolve.) |
| commit or open a PR | `fallow audit --base <ref>` |
| read a diff before approving it | `fallow review --base <ref> --brief` (orientation, never gates: deterministic and always exit 0, unlike the audit row) |
| prioritize refactoring | `fallow health --hotspots --targets` |
| ask who owns code | `fallow health --ownership` |
| check untested-but-reachable code | `fallow health --coverage-gaps` |
| consolidate duplication | `fallow dupes --trace dup:<fingerprint>` |
| find feature flags | `fallow flags` |
| check which architecture rules apply to a file before changing it | `fallow guard <files>` |
| check import cycles, boundaries and policy rules after changing code | `fallow architecture` |
| surface security candidates | `fallow security` |
| understand a finding | `fallow explain <issue-type>` |
| scope a monorepo | `--workspace <glob> / --changed-workspaces <ref>` (global flags, prefix any command) |
<!-- fallow:setup-hooks:end -->

<!-- prettier-ignore-end -->
