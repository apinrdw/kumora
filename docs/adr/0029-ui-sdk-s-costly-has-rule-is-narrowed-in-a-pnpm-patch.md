# ui-sdk's costly `:has()` rule is narrowed in a pnpm patch

`@ui-sdk/core`'s `web.css` styles a command palette's search row by `[data-slot="command"] :has(> svg):has([data-slot="command-input"])`. Nothing on its right end says which elements it is about, so Chromium asks every element of the page what it holds. Beside a rule such as Tailwind's `group-has-*` writes, `.a:is(.group:has(…) *)`, which the apps' styles have and ui-sdk's alone don't, an element inserted anywhere under a `data-slot` then has all that is round it styled again: one label put in a map of 3,000 nodes had 16,362 elements styled (measured in Chromium 156). The patch writes the rule as `:is([data-slot="command"] *):has(> svg):has([data-slot="command-input"])`, which matches the same elements with the same specificity and asks where an element is first: 15 are styled. It is the repo's first patched dependency, chosen by the owner (apinrdw/kumora#1287) over a build step that rewrites the selector, since pnpm applies it to every install (each developer's, CI's, Workers Builds' and the extension's) and writes its hash into the lockfile, which turbo's cache keys and the deploys' watch paths both read. 0.1.0-beta.26, the newest release then, still has the rule, which is reported upstream (https://github.com/vercel-labs/ui/issues/2644).

The patch names one version, so an update of ui-sdk fails to install with `ERR_PNPM_UNUSED_PATCH`. Take the old entry out of `patchedDependencies`, delete its file in `patches/`, install, and run `packages/ui`'s tests. If they pass, ui-sdk no longer has such a rule and this part of the patch is over; ADR-0030 says when its other part is. If they fail, narrow the selector that they print in the same way: `vp exec pnpm patch @ui-sdk/core@<version>`, edit `dist/web.css` in the folder it prints, then `vp exec pnpm patch-commit <folder>`. Never edit the installed file, which every worktree on the machine shares.

Sites:

- `packages/ui/tests/ui-sdk-styles.test.ts`
- `pnpm-workspace.yaml`

Source: apinrdw/kumora#1092, apinrdw/kumora#1287
