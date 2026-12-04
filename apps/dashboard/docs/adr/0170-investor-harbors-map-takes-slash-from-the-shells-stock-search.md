# Investor Harbor's map takes `/` from the shell's stock search

`/` outside a text field focused the shell header's stock search on every page (apinrdw/kumora#370: "`/` focuses the search from Market Live Waves"). Investor Harbor's header bar (apinrdw/kumora#893, "Header bar") puts its own search beside the map, which finds holders and custodians as well as stocks and refocuses the map instead of opening a stock page, and the spec gives it `/` ("Search a stock, holder or custodian", `/` to focus). So while a map is drawn, `/` outside a field focuses Investor Harbor's search and not the shell's. The start page and a focus with no map keep `/` for the shell's stock search, as every other page does. Investor Harbor's search hears the key on the document (`useDocumentKeyDown` in `components/search-key.ts`), which a key reaches before the window, where the shell's stock search hears it, and stops it there; both judge the key by one check, `asksForSearch`. A listener of the shell's moved to the document, or one of the page's moved to the window, gives the key back to the shell's search, or to both. Undoing it means `/` for the shell's search on every page again, another key for Investor Harbor's, and the tests that press it (`apps/e2e/tests/investor-harbor.spec.ts`).

Sites:

- `apps/dashboard/src/components/investor-harbor/focus-picker.tsx`
- `apps/dashboard/src/components/search-key.ts`
- `apps/dashboard/src/components/shell/stock-search.tsx`

Source: apinrdw/kumora#893
