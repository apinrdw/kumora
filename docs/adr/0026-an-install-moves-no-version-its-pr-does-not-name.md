# An install moves no version its PR does not name

A dist tag such as `latest` is resolved again by every install that changes the lockfile, so a relay feature (2026-11-09) and an oxc bump (2026-11-23) each moved TanStack Start in Production unasked. Dependencies, catalogs and overrides are therefore ranges or pins, which keep their locked version. Vitest is one version across the workspace, the one `vite-plus` pins: turbo runs its tasks in parallel on one shared Vitest cache, and Vitest 5.0.5 crashed with `ENOTEMPTY` when two of them cleared it after a lockfile change, which 5.1.1 fixes. So a `vite-plus` bump that moves its Vitest also moves every `vitest` range, and `scripts/catalog-pins.repo.test.mts` fails until it does.

Sites:

- `scripts/catalog-pins.repo.test.mts`

Source: apinrdw/kumora#816
