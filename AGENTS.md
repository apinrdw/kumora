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

Alchemy deploys `apps/web` and `apps/dashboard` through Workers Builds: `main` to production, `staging` to staging, every other branch to its own preview stage. `staging` is the default branch: a PR targets it. A Release ships the `staging` merge of a Release version bump that passed CI. The owner bumps the Release version (`version` in the root, `apps/dashboard` and `apps/web` `package.json`, kept equal by `scripts/check-release-version.mts`), pushes a Release tag (`v<version>-<YYYYMMDD>`) on that merge, then publishes a GitHub Release on that tag, which `.github/workflows/release.yml` fast-forwards `main` to. Pushing a tag alone never releases; `scripts/release-tag.mts` and `scripts/release-ci.mts` hold the tag rules. Only a hotfix targets `main`; `.github/workflows/sync-staging.yml` then opens a PR syncing `main` back into `staging`. Each app's stack is its `alchemy.run.ts`; the stage logic, Worker names and deploy script live in `packages/deploy` (see its `GLOSSARY.md`). A preview is destroyed when its PR closes or its branch is deleted, or by the daily Preview sweep, both in `.github/workflows/teardown-preview.yml`. Secrets come from the Infisical project `kumora`. `vp run dev` runs both apps fully locally with `bun alchemy dev`. The human steps are in `docs/runbooks/deploy.md`.

### Production data

Before reading a deployed stage's recorded days (a measurement, a research ticket), read `docs/agents/production-reads.md`: it names the session cookie to ask the owner for.

### Relay extension

A PR that changes `apps/extension` bumps `version` in its `package.json`, the owner's only way to tell unpacked builds apart; `scripts/check-extension-version.mts` fails it otherwise.

### Toolchain CLI

`vp` (Vite+) is the CLI for package work, and pnpm resolves packages underneath it (`docs/adr/0021-vp-is-the-cli-pnpm-resolves-underneath-turbo-still-runs-the-tasks.md`): `vp install`, `vp add`, `vp exec`, `vp dlx`, and `vp run <script>` for a root `package.json` script (`vp run check`, `vp run dev`). Bare `vp dev`, `vp build` and `vp test` are Vite+'s own commands, not the repo's scripts. Call pnpm and turbo themselves as `vp exec pnpm` and `vp exec turbo`: a global pnpm of another version, which a bare turbo also spawns, stops with a version error (`pmOnFail` in `pnpm-workspace.yaml`). The lockfile, `pnpm-workspace.yaml` and the catalog stay pnpm's, and turbo still runs the tasks.

### Vendored references

`repos/effect` and `repos/alchemy` are read-only `git subtree --squash` copies of the installed Effect and Alchemy versions.

- Read `repos/effect/LLMS.md` before writing Effect code. Consult `repos/alchemy` for Alchemy resources and props.
- Never edit `repos/`, and never import from it. Lint rejects the import.
- The `effect` and `alchemy` versions live once, in the `pnpm-workspace.yaml` catalog. A PR that bumps either also runs `git subtree pull --prefix repos/<name> <url> <tag> --squash` to the matching tag. Alchemy's subtree brings back its `submodules/*` entries, which break the Workers Builds clone: drop them with `git rm --cached`; `scripts/check-no-gitlinks.mts` fails until you do.
- After any filtered `vp add --filter <pkg>`, run a full `vp install`: a filtered add links only that package and the root, which leaves the other workspaces unresolved.

### ui-sdk

`@ui-sdk/core` sits in `packages/ui`, whose `src/styles/globals.css` loads its styles once, in the `ui-sdk` and `components` layers. `@ui-sdk/react` sits in `apps/dashboard` and `apps/extension`; add both to another workspace when it first imports them, since fallow rejects an unused dependency. Before using ui-sdk, follow the `ui-sdk` skill if it's installed, and read `apps/dashboard/node_modules/@ui-sdk/react/docs/llms.txt`. To build a new component, also search `apps/dashboard/node_modules/@ui-sdk/react/docs/core.md` by heading, and read `rendering.md` next to it.

### Briefing a subagent

Before writing an `Agent` prompt for an implementer or reviewer, read `docs/agents/subagent-brief.md`.

### Finishing a spec

When `/mattpocock-skills:implement-spec` completes, run the `post-implementation-review` skill before marking its PR ready.

### Turborepo

Before changing `turbo.json` or a turbo command, read `docs/README.md` in the installed `turbo` package (`node -p "require.resolve('turbo/package.json')"`), then the relevant `docs/` pages. They match the installed version.

### Pull requests

Before writing a PR body (opening a PR or rewriting one), invoke the `/mattpocock-skills:pr` skill and follow its template. Keep the attribution line your harness requires at the end.

List each ADR the PR adds, edits or supersedes, by title and path, under a `Decisions` heading in the PR body. Leave the heading out when there are none.

Outside a spec run, a change to `.github/`, `.githooks/`, `.claude/hooks/` or `scripts/` gets one `/mattpocock-skills:code-review` pass before handback.

A PR that touches `apps/{web,dashboard,extension,e2e}` or `packages/` needs two checks beside `ci.yml`'s jobs: `e2e`, which runs the whole Playwright suite, and its `e2e-evidence` status. After opening one, run `vp run e2e:evidence <spec...>` naming the specs that show the change, which records and posts their video. When nothing visible changed, open the PR as a draft instead, add the `no-e2e-evidence` label, then mark it ready: a ready PR without the label goes red at once. Rules: `.claude/skills/post-implementation-review/workspaces/e2e.md`.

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
- `vp` applies only the root config, never the vendored configs under `repos/`, which both tools ignore, as they do generated files (`routeTree.gen.ts`). `vp fmt` formats every file type it supports, Markdown, JSON and YAML included; `fmt.ignorePatterns` keeps machine-written files out, and a `prettier-ignore` range keeps fallow's managed block below as fallow writes it. Do not add inline ignore comments to silence a rule; fix the code or raise it.
- `scripts/check-skill-links.mts` fails on a relative link in `AGENTS.md` or any `SKILL.md` under `.claude/skills/` whose target is missing. CI runs it.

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
