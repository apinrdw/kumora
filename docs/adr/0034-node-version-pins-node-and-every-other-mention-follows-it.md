# .node-version pins Node, and every other mention follows it

CI ran Node 24 while the dev machine ran 26, which Vite+ took from the open `engines.node` range. That hid faults: a planted memory fault failed 40 of 40 runs on 24 and 22 of 40 on 26 (dashboard ADR 0045). So one file at the repo root, `.node-version`, names the Node of the dev machine, CI and Workers Builds. It is the one pin all three read: Vite+'s `node` shim takes the nearest `.node-version` before any `package.json` field, `setup-vp` takes it by `node-version-file`, and Workers Builds takes it from the repo root although each connection's root directory is an app's. With 24 in the file both Previews were built on 24.24.0, and with 22 on 22.24.0 (31 December 2026).

`devEngines.runtime`, which `vp env pin` writes by default, was refused: pnpm 12 counts it as a dependency, so a frozen install fails until the lockfile holds a Node. Workers Builds does not document reading it either. A `NODE_VERSION` build variable would be a second pin, out of the repo's sight.

The file holds a major alone, as the workflows did, so each reader takes that line's fixes without a PR. The trade-off: two machines can be a minor release apart for a while.

`engines.node` and the `@types/node` ranges can't read a file, so `scripts/node-pin.repo.test.mts` holds them, and the workflows, to the pin. It also fails when it runs on another Node. A new major therefore always changes the root `package.json`, which is in turbo's global hash and in both connections' watch paths: every cached pass misses, and both apps build. So `.node-version` itself is added to neither.

Sites:

- `scripts/node-pin.repo.test.mts`
- `.github/workflows/ci.yml`
- `.github/workflows/e2e.yml`
- `.github/workflows/idx-rule-list.yml`
- `.github/workflows/release.yml`
- `.github/workflows/teardown-preview.yml`
- `.github/workflows/unit-tests-cache.yml`

Source: apinrdw/kumora#1332
