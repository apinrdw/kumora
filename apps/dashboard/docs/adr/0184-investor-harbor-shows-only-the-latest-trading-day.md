# Investor Harbor shows only the latest trading day

Investor Harbor was drawn as of a trading day a picker chose (‹ 17 Dec 2026 ›), carried in the URL as `?day=`. In the Dec 2026 redesign the owner dropped the picker: the page always draws the latest trading day, and a link naming another day opens the latest, losing `?day=`. Who holds a stock now is the page's one question, and past holdings stay on the stock page and in Investor Tides, so a day picker here was a second history view to keep right. Other pages, such as Market Ocean, still play recorded days, so a reader may expect the same here; undoing it means bringing back the picker, the `day` search field and a read of any built day's bands.

Sites:

- `apps/dashboard/src/components/investor-harbor/investor-harbor.tsx`
- `apps/dashboard/src/domain/holdings.ts`
- `apps/dashboard/src/lib/investor-harbor-search.ts`
- `apps/dashboard/src/routes/_app/investor-harbor.tsx`
- `apps/dashboard/src/server/holdings/investor-harbor-schema.ts`
- `apps/dashboard/src/server/holdings/investor-harbor.ts`

Source: apinrdw/kumora#1053
