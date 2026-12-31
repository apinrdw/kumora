# Finishing a spec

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
