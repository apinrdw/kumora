# A combined above its accounts is kept when its % confirms it

An investor's securities accounts sum to its combined shares in every daily above-5% report until 27 Nov 2026. On 30 Nov, MYOH's ST INTERNATIONAL CORPORATION has combined shares of 1,302,479,275 at 59.03%, but its one listed account holds 1,204,136,359 with a Perubahan of 0. October's above-1% report already gave it 1,302,479,275 scripless shares at 59.03%, so the combined count is taken as right and an account as missing. Failing the day would leave every stock without it, and each later day with the same gap too. So when no reading sums, every count of that side has one reading, the combined is above the accounts' sum, and the printed % of the stock's listed shares (found as ADR 0130 finds them) is the combined's and not the accounts' sum's, the parser stores the combined as published and the accounts as listed. Both days' columns are read so. Any other mismatch fails the day as before, a combined below its accounts included. A gap too small to change the 2-decimal % also fails: the % can't say which count is right.

So a stored holder's shares can exceed its accounts', against the comment in `holdings-migrations/0010_above_5.sql`, an applied migration that keeps its wording. Its move is by the combined shares, as every holder's: MYOH's is Up on 30 Nov with no broker in Through, since no listed account changed. Custodian totals count listed accounts only.

Sites:

- `apps/dashboard/src/server/holdings/above-5.ts`

Source: none
