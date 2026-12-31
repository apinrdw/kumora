# Every D1 is created in apac, and replacing one copies nothing

**A change that replaces one of these databases loses its data.** Alchemy creates the new database empty, points the Worker at it and deletes the old one. No declaration passes `clone`, so nothing is copied. Only Production's ArchiveDb and DayCloseDb outlive it, because `RemovalPolicy.retain` leaves the old database in the account, but the Worker still reads the empty one. A new explicit name, `primaryLocationHint` or `jurisdiction` each replaces the database, and raising `AUTH_DB_ROLL` is a new name. Such a change must bring back a clone of its own, as the move below did.

Production requests are served from Singapore. A D1 created without a location hint landed in western North America (AuthDb, HoldingsDb) or western Europe (BrokerTotalsDb), so each query that skips the session cookie cache paid about 0.4 s. Each D1 therefore carries `primaryLocationHint: "apac"` on every stage, with no per-stage branch, so staging rehearses each production cutover.

A D1's location is fixed when it is created, so adding the hint replaced each database that predated it. Each replacement passed `clone` with the stage's previous database id, read from Alchemy's state row for the same logical id. Alchemy copies (exports and imports) the old database into the new one only when it creates the new one, so later deploys ignore `clone`. A stage deploying for the first time had no state row and started empty. A state row that named no database stopped the deploy, rather than replacing the database without copying it.

The databases moved one at a time, AuthDb first because its data cannot be rebuilt. HoldingsDb and BrokerTotalsDb followed once each one's export was known to fit D1's export and import limits (a 5 GB import, a 100 KB statement, 52-bit export precision, no virtual table): 104 MB on 2026-11-24, and 115 MB in about 1.05 million rows on 2026-11-25. ArchiveDb (apinrdw/kumora#659) and DayCloseDb were declared with the hint from the start, with nothing to clone.

During a cutover, the old database refuses queries while D1 exports it, and anything written between the export and the switch is lost. The owner therefore published each production Release that moved one outside IDX market hours.

We rejected these alternatives:

- Reading admin sessions through the cookie cache. A ban or a role change would then take up to 5 minutes to reach admin pages.
- Pinning the Worker near the databases. BrokerTotalsDb sat on another continent.
- A maintenance mode. It needs new code for a one-off cutover.
- Rebuilding HoldingsDb and BrokerTotalsDb from source. The stock pages would show gaps until the rebuild finished.

If a deploy fails partway through a clone, the new database exists but is incomplete, and the next deploy will not clone again. Delete the new database before retrying.

`clone` came out once every production cutover had landed: AuthDb and HoldingsDb on 2026-11-24, BrokerTotalsDb on 2026-11-25, each reported in APAC (Tokyo) by the D1 API. Left in, it would copy again on any later replace, from a source that may be gone.

The move took admin pages' fresh session read (`authorize`) from a p50 of about 390 ms to about 180 ms from Singapore, measured on 2026-11-25. That is short of the hoped-for well under 100 ms. Reading the session and its user in one joined statement (apinrdw/kumora#689) brought it to about 92 ms.

`apac` names a region, not a city. A query's `served_by_colo` showed production's primaries on 2026-11-25: AuthDb and BrokerTotalsDb in Tokyo (NRT), HoldingsDb in Seoul (ICN), ArchiveDb in Singapore (SIN). ArchiveDb answers an admin page's batch in 13–35 ms, so the location matters more than the statement count. Four of six throwaway apac databases created the same day landed in SIN.

AuthDb therefore got an explicit name with a roll number, `AUTH_DB_ROLL`, and `clone` again. Raising the roll renamed it, which made Alchemy create a new apac database and copy the old one into it, the same cutover as the first move.

Roll 2 (2026-11-25) copied production's AuthDb whole, keeping every user, session and account, but landed in Osaka (KIX). `authorize` stayed at a median of about 97 ms. Roll 3 (2026-11-25) landed in Hong Kong (HKG), again with every row, and brought `authorize` to a median of about 55 ms, from about 390 ms before the move. The owner stopped re-rolling there rather than pay another production cutover for Singapore's 15–30 ms. `clone` came out of AuthDb again; its name keeps `AUTH_DB_ROLL` at 3, and raising the roll now would replace AuthDb without copying it.

ArchiveDb holds a virtual table since 2026-12-24, the trigram index of disclosure titles (ADR 0197), which a D1 export refuses. A change that clones ArchiveDb drops that index and its triggers first, and a migration after the clone rebuilds it, as ADR 0197 sets out.

Sites:

- `apps/dashboard/alchemy.run.ts`

Source: apinrdw/kumora#658
