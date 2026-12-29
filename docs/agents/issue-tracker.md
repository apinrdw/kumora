# Issue tracker: GitHub

Issues and specs for this repo live as GitHub issues. Use the `gh` CLI for all operations.

## Conventions

- **Create an issue**: `gh issue create --title "..." --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `gh issue view <number> --json number,title,body,labels,comments,blockedBy --jq '{number, title, body, labels: [.labels[].name], blockedBy: [.blockedBy.nodes[].number], comments: [.comments[].body]}'`. `gh` refuses `--comments` beside `--json`, and `blockedBy` is an object whose `nodes` hold the blockers.
- **List a parent's sub-issues** (a spec's tickets): `gh api repos/{owner}/{repo}/issues/<parent>/sub_issues --jq '.[] | {number, title, state, labels: [.labels[].name]}'`.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Make an issue a sub-issue of a parent**: `gh issue create --parent <parent> ...`, or `gh issue edit <parent> --add-sub-issue <child>` afterwards (`gh` 2.94+). Older `gh`: `gh api --method POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>` (database id, as in **Blocking** below). Without sub-issues, put `Part of #<parent>` at the top of the child body.
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: `gh issue close <number> --comment "..."`

Infer the repo from `git remote -v`; `gh` does this automatically when run inside a clone.

## Claiming an issue

Every agent session shares one GitHub login, so an assignee cannot tell sessions apart, and a stacked PR never links its issue (GitHub links closing keywords only on PRs into the default branch, `staging`, so an issue closes when its work reaches Staging, not Production). The `in-progress` label is the claim.

- **Pick**: take a `ready-for-agent` issue only if it lacks `in-progress`: `gh issue list --label ready-for-agent --json number,title,labels --jq '[.[] | select(all(.labels[]; .name != "in-progress"))]'` (the jq filter, not `--search`: search lags a fresh label by up to a minute). A named issue that has `in-progress` is taken: read its claim comment and stop unless the user says to take it over.
- **Claim**: before the first code change, `gh issue edit <n> --add-label in-progress`, then `gh issue comment <n> --body "Claimed on branch <branch>."`. The orchestrator claims for each subagent it starts, before starting it.
- **Release**: the merged PR's close of the issue ends the claim. On abandoning the work, `gh issue edit <n> --remove-label in-progress`.
- **A criterion that neither the merge nor a later check proves** (the next Release's timings, a trading day's figures) gets an issue of its own before the merge, saying when somebody can check it. The merge closes the ticket, and nobody returned to #1184 for the release timings it still owed.

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature requests; `/triage` reads this flag.)_

When set to `yes`, PRs run through the same labels and states as issues, using the `gh pr` equivalents:

- **Read a PR**: `gh pr view <number>` for its body, `gh pr view <number> --comments` for the comments alone, and `gh pr diff <number>` for the diff.
- **List external PRs for triage**: `gh api --paginate 'repos/{owner}/{repo}/pulls?state=open' --jq '.[] | select(.author_association | IN("OWNER","MEMBER","COLLABORATOR") | not) | {number, title, author: .user.login, author_association, labels: [.labels[].name]}'`.
- **Comment / label / close**: `gh pr comment`, `gh pr edit --add-label`/`--remove-label`, `gh pr close`.

GitHub shares one number space across issues and PRs, so a bare `#42` may be either: resolve with `gh pr view 42` and fall back to `gh issue view 42`.

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Run **Read an issue** above. `gh issue view <number> --comments` prints the comments alone, without the body.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a single issue with **child** issues as tickets.

- **Map**: a single issue labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body. `gh issue create --label wayfinder:map`.
- **Child ticket**: an issue linked to the map as a GitHub sub-issue (see **Make an issue a sub-issue of a parent**). Where sub-issues aren't enabled, add the child to a task list in the map body and put `Part of #<map>` at the top of the child body. Labels: `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Once claimed, the ticket carries `in-progress`.
- **Blocking**: GitHub's **native issue dependencies**, the canonical, UI-visible representation. Add an edge with `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, where `<blocker-db-id>` is the blocker's numeric **database id** (`gh api repos/<owner>/<repo>/issues/<n> --jq .id`, _not_ the `#number` or `node_id`). GitHub reports `issue_dependencies_summary.blocked_by` (open blockers only, the live gate). Where dependencies aren't available, fall back to a `Blocked by: #<n>, #<n>` line at the top of the child body. A ticket is unblocked when every blocker is closed.
- **Frontier query**: list the map's open children (`gh issue list --state open`, scoped to the map's sub-issues / task list), drop any with an open blocker (`issue_dependencies_summary.blocked_by > 0`, or an open issue in the `Blocked by` line) or the `in-progress` label; first in map order wins.
- **Claim**: as in **Claiming an issue**, the session's first write.
- **Resolve**: `gh issue comment <n> --body "<answer>"`, then `gh issue close <n>`, then append a context pointer (gist + link) to the map's Decisions-so-far.
