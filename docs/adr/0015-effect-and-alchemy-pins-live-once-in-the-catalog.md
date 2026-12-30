# Effect and Alchemy pins live once in the catalog

The `effect` and `alchemy` versions are pinned once, in the `pnpm-workspace.yaml` catalog. Two Effect copies break `Context.Service` and `Schema.TaggedError` identity. The installed packages are also the only copy of the two sources that agents read (**Effect and Alchemy sources** in `AGENTS.md`), so a bump here moves the code and its reference together. A second copy, vendored in the checkout until December 2026, was 24,181 of its 27,152 files, and each bump had to pull it to the matching tag. `catalogMode` only governs pnpm's own add, and `vp add` ignores catalogs (vite-plus#1835), so `scripts/catalog-pins.repo.test.mts` rejects any non-catalog specifier for these packages.

Sites:

- `pnpm-workspace.yaml`

Source: none
