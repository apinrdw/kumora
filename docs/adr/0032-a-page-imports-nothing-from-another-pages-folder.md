# A page imports nothing from another page's folder

In December 2026 two helpers imported from Market Ocean's folder brought its day view into what Market Summary loads, and nothing on the page or in review showed it. Each dashboard page is therefore a boundary zone in fallow: its component folders and its route files. The admin pages share one zone, so do the sign-in and account pages, and the shell has its own. A zone may import no other zone, not even a type or a late `import()`, and the commit gate and CI's `fallow` job fail a new import that does. What several pages use sits at the root of `apps/dashboard/src/components`, in `components/k`, or in `lib` and `domain`.

`scripts/check-page-modules.mts` stays beside it. That check builds the client and fails when a page starts with a module on its list, by whatever path the module came in; it knows nothing of a module nobody listed. The zones read the source and refuse any import between two pages, listed or not.

The zones leave two gaps. A file in no zone is unrestricted, so a shared file that imports a page's code passes, and so does a new page's folder until it is added to the zones. Rules for the shared folders and for `server` were tried and left out: they need a list of the server files a browser may run, which every new one would have to join.

Sites:

- `.fallowrc.jsonc`

Source: apinrdw/kumora#1315
