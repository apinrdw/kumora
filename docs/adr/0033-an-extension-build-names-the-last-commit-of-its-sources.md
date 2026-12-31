# An extension build names the last commit of its sources

A build of the relay extension carries a stamp in its manifest's `version_name`, which chrome://extensions shows in place of the version, and in Copy diagnostics: the last commit that touched `apps/extension`, a workspace package it depends on (relay, ui, deploy) or `pnpm-lock.yaml`, and that commit's date, as in `0.0.84 (0123456789 2026-12-31)`. The version alone can't tell every two builds apart, since a change to a shared package needs no new one (ADR 0016). The rule that a change to the extension raises the version stays.

- **Not `HEAD`.** Most commits change nothing the extension bundles, and two builds of the same sources must carry the same stamp.
- **The whole lockfile.** An update of an outside package may change nothing else the extension could be judged by. An update that only another app uses changes the stamp too.
- **`-dirty`** follows the hash when a source, a new file included, differs from the commit.
- **`commit unknown`** stands in place of the commit when the checkout can't tell: no git, no history, or a shallow clone cut off before the commit. Git shows a shallow clone's oldest commit as adding every file, so taking its answer would name a wrong commit. The e2e jobs check out shallow and build one to test, never one the owner loads. CI's `static` job has the full history.
- **Turbo never caches the build.** A cached build is found by the files' content, which doesn't hold the commit: a build made before its change was committed would come back with `-dirty`, and one from another branch with that branch's commit. The build takes about 1.5 s, so nothing is lost by running it each time.

Rejected: a hash of the sources, which turbo could replay and a shallow clone could work out. It names no commit, so nobody could look it up.

Sites:

- `apps/extension/build-stamp.ts`
- `turbo.json`

Source: apinrdw/kumora#1313
