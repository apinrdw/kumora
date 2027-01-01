# Types are checked by tsrs through vp check, with type-aware lint on

`vp check` lints, formats and type-checks the whole repo in about 1.5 s, against about 7 s for a turbo `tsc --noEmit` task per package. The root `vite.config.ts` turns on `lint.options.typeAware` and `typeCheck` (tsrs refuses to type-check without type-aware linting), so `vp check` reports TypeScript's diagnostics and the correctness category's type-aware rules (await-thenable, no-base-to-string and the rest). tsrs follows each file's nearest `tsconfig.json`, so per-package options such as `noUncheckedIndexedAccess`, the ES2022-only lib and the dashboard tests' own tsconfig still apply. One cached root turbo task, `//#vp-check`, runs `vp check --deny-warnings` over every file in the repo and replaces the per-package `typecheck`, `lint` and `format:check` tasks and their root counterparts; no package has those scripts any more. The pre-commit hook alone sets `KUMORA_LINT_UNTYPED`, which turns both options off, so a commit stays a fast lint and format check while CI's `vp check` still checks types. `typescript` stays a devDependency for editors and type imports, and no check runs `tsc` beside tsrs.

The risk is that tsrs is young: it is a Rust port of TypeScript, so it can report an error `tsc` doesn't. The risk is smaller since vite-plus 1.12.0, which pins `tsrs` 7.1.0, the first stable 7.1 release (based on TypeScript 7.1.2), where earlier versions pinned prereleases. Its beta reported a false TS5115 at `packages/server/src/bridge.ts`'s `import("cloudflare:workers")` (oxc-project/tsrs#1113), which an explicit return type worked around until a release with the fix shipped. Going back to tsc means a `typecheck` task per package again and turning `typeCheck` off. This reverses ADR-0011, which left type-aware rules off and kept `tsc --noEmit` as the type gate; ADR-0011 is marked superseded by ADR-0022, which carries its Oxlint and Oxfmt choice forward.

Sites:

- `turbo.json`
- `vite.config.ts`

Source: apinrdw/kumora#729
