# A one-word ultimate beneficial owner is matched within its stock

Investor Harbor matches a person across stocks by holder key (ADR 0143), and a register report names people in one word as well as in several. Two stocks' ultimate beneficial owners called Rudy are likelier two people than one, and an owner's link would put one behind the other's company (apinrdw/kumora#835, story 32). So a key of one word (`isOneWord` in `src/domain/holdings.ts`) names an ultimate beneficial owner within the stock whose report names it, alone: it is that stock's holder of the key, when it has one now or on its Off list, and no other stock's.

One function decides it, `personsOf` in `server/holdings/investor-harbor-person.ts`, for a stock's owners, the stocks that report a focus, a focus within a stock and the search; the view model and the links take its answer (`of`) as read. It is SQL, so that a row of another person's is left out before any row budget (ADR 0133). A key is its stock's holder's when a block of the day or a row of the month lists it there, a repeat block's included, or when its identity's newest leaving has a name the stock listed under the key, whatever name that identity was first listed under and however many leavings are newer: the Off list drawn may leave such a leaving out, and it is one person all the same.

A focus within a stock is no holder focus with a filter: the read makes it an `OwnerFocus`, which the statements of a holder focus don't take, and `ownerRead` in `server/holdings/investor-harbor.ts` asks for that stock's rows alone. Its answer has no holding, hop, custodian or Off list by construction, and the holdings it reads, to tell whether the person is a holder there, are read by stock and by no key. So another stock's rows of the key can't enter it, whatever is added to the holder focus's read. The other way, a one-word holder focus takes into view only the stocks with a block or a holding of its key; one that reports the name and isn't in view by that gives it, if the person is its holder by a leaving, its report and issuer alone. Filtering each statement of the holder focus's read by the stock was tried, and let another person's rows in four times, each through a branch that missed the filter.

A key of several words is one person in search, focus and hops. A one-word owner that is no holder of its stock is searched as that stock's, and focused by its key with the stock beside it, `?holder=RUDY&of=AADI`: that focus holds nothing and is reported by that stock alone. `?holder=RUDY` is the holder of the key, as it was before owners were drawn, and a stock reports it only if it holds that stock or left it. A stock focus draws no other stock through a one-word owner. A URL with an `of` whose stock has a holder of the key, now or on its Off list, opens on the holder, without it. An `of` on a key of several words is dropped.

A holder's own cross-stock match is unchanged: a one-word holder is one holder across stocks (ADR 0143), as its holdings are in the published reports under that name.

The alternative was to not draw or focus such an owner outside its stock's map, and it costs the search of a person a company does report. Undoing it means matching one-word names across stocks, where the reports print nothing to tell two people apart.

Sites:

- `apps/dashboard/src/components/investor-harbor/side-panel.tsx`
- `apps/dashboard/src/domain/holdings.ts`
- `apps/dashboard/src/lib/investor-harbor-owners.ts`
- `apps/dashboard/src/lib/investor-harbor-search.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-person.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-reported.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-schema.ts`
- `apps/dashboard/src/server/holdings/investor-harbor.ts`
- `apps/dashboard/tests/server/shareholding/investor-harbor-one-word-owners.test.ts`

Source: apinrdw/kumora#835, apinrdw/kumora#852
