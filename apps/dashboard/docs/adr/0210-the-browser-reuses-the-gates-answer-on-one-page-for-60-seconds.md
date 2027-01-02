# The browser reuses the gate's answer on one page for 60 seconds

Each chip, tab, sort and stock pick waited for the sign-in gate to answer again, though the member hadn't left the page. The owner decided on 30 December 2026 that the browser may keep the gate's answer for up to 60 seconds on one page:

- It is reused only in the browser, only while the path stays the same and the address changed, and never for admin pages. A refresh of the same address always asks.
- The time counts from the last real ask, and a reuse doesn't extend it.
- It is dropped at the start of every real ask that a navigation makes, on sign-in, on sign-out, on Viewing as, and when an admin or refused page opens. A hover's own ask neither stores nor drops it.

Every data read still checks the session itself, and the access policy still decides on the server (ADR 0040): the browser only repeats its answer. Admin pages keep their fresh session read (ADR 0124).

**The cost we accept.** A suspended member can change filters and tabs, on data already in their browser, for up to a minute more. After a change of account in another tab, a page already open can keep the old name until its next page change or refresh, or for up to a minute.

Two asks remain. The first chip after a full page load asks, because only the server has asked by then. So does a click on a link whose hover had no kept answer to use, because that hover's own answer isn't stored.

Sites:

- `apps/dashboard/src/lib/gate-answer.ts`
- `apps/dashboard/src/lib/account-change.ts`

Source: apinrdw/kumora#1334
