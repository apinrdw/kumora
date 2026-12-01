# A one-word ultimate beneficial owner is matched within its stock

The Holder map matches a person across stocks by holder key (ADR 0143), and a register report names people in one word as well as in several. Two stocks' ultimate beneficial owners called Rudy are likelier two people than one, and an owner's link would put one behind the other's company (apinrdw/kumora#835, story 32). So a key of one word (`isOneWord` in `src/domain/holdings.ts`) names an ultimate beneficial owner within the stock whose report names it, alone: it is that stock's holder of the key, when it has one now or on its Off list, and no other stock's.

A key of several words is one person in search, focus and hops. A one-word owner that is no holder of its stock is searched as that stock's, and focused by its key with the stock beside it, `?holder=RUDY&of=AADI`: that focus holds nothing and is reported by that stock alone. `?holder=RUDY` is the holder of the key, as it was before owners were drawn, and a stock reports it only if it holds that stock or left it. A stock focus draws no other stock through a one-word owner. A URL with an `of` whose stock has a holder of the key opens on the holder, without it. An `of` on a key of several words is dropped.

A holder's own cross-stock match is unchanged: a one-word holder is one holder across stocks (ADR 0143), as its holdings are in the published reports under that name.

The alternative was to not draw or focus such an owner outside its stock's map, and it costs the search of a person a company does report. Undoing it means matching one-word names across stocks, where the reports print nothing to tell two people apart.

Sites:

- `apps/dashboard/src/components/holder-map/side-panel.tsx`
- `apps/dashboard/src/domain/holdings.ts`
- `apps/dashboard/src/lib/holder-map-owners.ts`
- `apps/dashboard/src/lib/holder-map-search.ts`
- `apps/dashboard/src/server/holdings/holder-map-reported.ts`
- `apps/dashboard/src/server/holdings/holder-map-search-list.ts`

Source: apinrdw/kumora#835, apinrdw/kumora#852
