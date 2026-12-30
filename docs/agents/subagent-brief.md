# Briefing a subagent

What every implementer or reviewer brief in this repo carries. A brief points at this file and adds only its own: the integration branch, the ticket, the notes folder, and what this spec settled.

## Pointers, not restatement

- The issue is claimed (`in-progress`, per **Claiming an issue** in `docs/agents/issue-tracker.md`) before the brief goes out; say so in the brief.
- The spec and ticket by the command under **Read an issue** in `docs/agents/issue-tracker.md`: a bare `gh issue view <n>` leaves out the comments, and a triaged ticket keeps its agent brief in one. Name the sections of a spec doc the agent needs (for `docs/specs/*.md`, the config sections and **Gotchas**; the runbooks and provisioning sections are for humans) so it reads those and skips the rest.
- The exact config: the spec doc under `docs/specs/`.
- The decisions: the `Decision:` pointers in the files the ticket touches, and the ADRs they name.
- Repo rules: `AGENTS.md`. Review rules: `CODING_STANDARDS.md`.
- Shared notes for later agents: `~/.t3/notes/<repo>/<spec>/`, never the checkout or `/tmp` (a tmpfs here: a reboot during spec #244 wiped its notes before the retro read them). Ask the agent to leave one short file there (`<ticket>.md`, under 40 lines) with what the next ticket's implementer should reuse or avoid. A read-only agent (`Explore`, `Plan`) cannot write files: ask it to return the notes in its report, and save them yourself.

## An implementer's steps

1. In its own worktree: `git fetch origin`, then a branch at `origin/<integration>`, without tracking it. `git rev-list --count HEAD..origin/<integration>` prints `0`. `vp install` before the first repo script.
2. Read the pointers above and the notes folder, and look up each term you touch in the touched workspaces' `GLOSSARY.md` (`docs/agents/domain.md` has the commands).
3. Build the ticket test-first (the `mattpocock-skills:tdd` skill), and stay inside it: other tickets own the rest, and one may be in flight beside it.
4. Commit early and in small logical commits: uncommitted work is what a killed agent loses.
5. Before reporting, merge `origin/<integration>` and rerun the checks if it moved, of e2e what **Done means** says.
6. A criterion that can't be met is reported, not dropped. Pushing, PRs and GitHub issues stay with the orchestrator; it starts no subagents.

## A ticket that replaces something

Before the swap, list what the old code does that the ticket doesn't mention (its pointer, touch, wheel and keyboard inputs, combinations of them, resize, narrow and phone widths, focus moving by itself), and give each a test that passes on the old code. The swap keeps those tests green, or the report names the behaviour given up. The Spec reviewer gets the list. Specs #770 and #780 lost five such behaviours to a rebuild, each found only in review: a wheel during a drag, a tap's tooltip, the reader's place on a resize, a tooltip kept on a phone's screen, and hover over recovered focus.

## A ticket that answers input

One that lays something over a surface taking input, or changes state a drag reads. Before coding, list every place, gesture and interruption from the library's own source, with what each should do; `docs/research/lightweight-charts-gestures.md` has a chart's. One seeded test draws from the whole list, and every reviewer gets it. Spec #1210 went case by case, and each of its first three review rounds found a gesture bug. The third's fixer wrote the list and tested it whole, which left the fourth one: a toggle pressed twice during a drag.

## Shell

- The working directory persists between Bash calls: run from the worktree root with paths from there, or use absolute ones. A `cd apps/<app>` repeated in a later call fails.
- The fallow hook refuses the whole command, so an edit goes in a call before its `git commit`, not in a chain with it. `vp exec fallow audit --quiet` before the first commit finds the complexity it would block on.
- A result over 30 KB comes back as a 2 KB preview, so read the docs a brief names one per call, and a longer one in parts, never cut to a line width.

## Worktree guard

For a native `Agent` with worktree isolation only, whose shell refuses any command it cannot prove stays inside its worktree. A `delegate_task` child has no such guard; leave this section out of its brief.

- Each `git` command gets a Bash call of its own, plain and run where the shell starts, the worktree root: beside `$?`, 47 of 105 were refused. Without `git` or a heredoc, a command may use `$?`, variables and a `VAR=` prefix (1,170 of 1,174 ran, 18 November to 26 December 2026).
- Create and change files with the Write and Edit tools. For an edit too big for Edit (many replacements, a rename across files), Write a script to the scratchpad and run it as `python3 <path>`, which passes. A heredoc may be refused.
- A check you ask for prints its answer: `git rev-list --count`, not `git merge-base --is-ancestor`, which answers only in its exit code.

## A standards review

A review run in **Finishing a spec** (`docs/agents/finishing-a-spec.md`). Its brief carries:

- Read-only in the checkout: no edits, suites, builds or subagents, and the PR's checks are the orchestrator's to wait for. Read `AGENTS.md`, `CODING_STANDARDS.md`, then the whole diff with its tests and comments, look up each glossary term it touches in the touched workspaces' `GLOSSARY.md`, and follow each `Decision:` pointer in the touched files to its ADR.
- Check that the code does what its comments, tests and ADRs say, and prove a doubt by running it: a small script in the scratchpad that calls the changed code, for a parser over files it makes up. PR #1216's review proved 4 of its 10 code findings so; Codex had found none of the ten.
- The concerns earlier rounds rejected, with their measured reasons, by the path of the notes that hold them.
- "Report every breach you find in one go, however small, with no word limit. Give each its file:line, the rule and where it is written, and an example of what goes wrong. Label **wording** a finding that asks only for a change to a comment, a glossary entry, an ADR's text or a pointer, and **code** every other one, false text a member sees included. A false sentence is a breach; one that is merely not exhaustive isn't. Leave out style preferences and what lint enforces. "No findings" is a fine answer."

Specs #1165 and #1171 capped the report's length, and their wording findings came out a few per round; in each, the first round to ask for all of them got five.

## Secrets

Never print a secret value; hash prefixes only. Never run `alchemy deploy` or `alchemy destroy` on a cloud stage, push a branch, or change a Cloudflare setting unless the brief says so.

## Done means

- The verify command or test the spec names passes, with the exact command and output in the report.
- From the repo root: `vp run check`, which is what CI runs (a review round's fixer runs only the tests of what it changed), and the lint and format commands in `AGENTS.md` exit 0. Run the check in the background, its output and exit code to a log: it can outlast a foreground call's 10 minutes, and a `timeout 590` before it killed two healthy ones. Leave the files alone until it ends, since it reads them as it goes.
- A reader of outside documents (a PDF form, a spreadsheet) keeps to **Readers of outside documents** in `CODING_STANDARDS.md`, and has run over at least 50 stored Production files of each layout it reads, or all of them when there are fewer, fetched as `docs/agents/production-reads.md` says. The report gives, per layout, how many it read, refused, and got wrong against a second way of reading them. Spec #1099's reader matched its few fixtures and was wrong on 14 of the first 62 real forms.
- A Vitest test that is slow on purpose sets its own `timeout`. Run each new or changed test file directly (`vp exec vitest run <file>` in its workspace) once: that allows 2.5 s, half what CI and `vp run check` do (`vitest.timeout.mts`), so a test that would time out on CI times out here first.
- An e2e change passes the whole project it touches locally, once a ticket: `E2E_PROJECTS=<project> vp run test:e2e`, by the names in `apps/e2e/playwright.config.ts`, in the background as the check. A `-g` run doesn't count for it, and the report gives the project's test count: spec #1177's new tests seeded days that broke another tab's test, unseen in seven sessions of `-g` runs. After it, a fix, a merge or a review round reruns only the specs that failed or that cover what changed, since the integration PR's `e2e` check runs the whole suite: seven more whole runs of `trading-day` in spec #1210 took 125 minutes and found one flake. Naming a spec file works only for a project that waits on `setup` alone; the config refuses the others. A per-ticket implementer inside an implement-spec run posts no evidence; the session that owns the integration PR runs `vp run e2e:evidence` on it.
- A new entry file, such as a `scripts/*.mts` that a command runs, lands in the same commit as the `package.json` script that runs it. Until then fallow's commit gate blocks it as an unused file.
- A name is exported only when another file imports it in the same commit.
- Each commit message ends with the attribution line the harness requires. Servers stopped, worktree clean.

## Report

Branch, worktree path, commit list, each check's exact command, exit code and test count, deviations from the spec, open concerns, the criteria it did not see pass, and each defect it saw and left alone, an older one or a flaky test too, with how to see it.

A fixer also quotes, for each finding, the line that answers it as committed (`git show HEAD:<path>`). Two of spec #1210's fixes were reported done after the script that made them had stopped half way, and came back as findings a round later.

## Fan-out

At most 20 subagents run at once. Any spawned past that fails at once with "Concurrent subagent limit reached" and is not queued, so send a fan-out over 20 in waves: start the next wave as the last one finishes. Spec #643's 26 judges, sent in one message, lost 9 and had to be resent by hand.

## CPU and memory

Ports are per run (`apps/e2e/support/ports.ts` says how a preset one is treated) and local state is per worktree, so parallel implementers run `vp run test:e2e` with no lock. The machine is what they share, with each other and with other sessions:

- Give each e2e run `--workers=<cores / runs>`. Two runs at 8 workers each on 16 cores timed out sign-in specs; at 4 each, both passed.
- Before e2e, a bench or `vp run check`, wait until `free -g` shows 8 GB available, and run one of them at a time. Spec #790's first implementer was killed out of memory running e2e beside two other suites.
