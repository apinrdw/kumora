# Oracles test a package's design through the gap check

`@tanstack/oracles` checks a module's documented promises (laws) against an independent model over generated histories, and its gap check mutates the owned code to show each change no law notices. It is installed in the package whose code it owns, starting with `packages/relay`, where `tests/schedule.oracle.ts` holds the IDX market schedule. Oracle files are `tests/*.oracle.ts` with their own `vitest.oracle.config.ts`, so the package's `vitest run` and turbo's `test` task leave them out; they run only through `oracle-gaps`, which runs every mutant against them. The oracles lint preset is left out: it needs ESLint 9 with typescript-eslint, which does not support TypeScript 7, so `vp lint` covers the oracle files as it covers every other file. The rules agents follow are the `@tanstack/oracles` block in `packages/relay/AGENTS.md`, for an oracle in any package. The root `AGENTS.md` says when to read it, since Codex loads only the files between the root and its working directory, and Claude Code loads that one through the `CLAUDE.md` beside it. The skills are pointers in `.agents/skills/oracles-*`.

Sites:

- `packages/relay/vitest.oracle.config.ts`

Source: none
