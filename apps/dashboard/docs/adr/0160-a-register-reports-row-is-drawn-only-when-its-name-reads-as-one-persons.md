# A register report's row is drawn only when its name reads as one person's

A register report's ultimate-beneficial-owner table should name individuals, and companies also fill it with companies, the public, a family, the state, officers holding for a company, several names in one cell, and pointers to another part of the report (apinrdw/kumora#835, "Which rows are drawn"). Investor Harbor draws, searches and focuses only a row whose name reads as one person's; the side panel lists any other as printed. One function says which, `namesOnePerson`, and the parse stores its answer with the row (`register_report_owner.one_person`), so the map, the search and the panel can't disagree and SQL can filter, count and limit by it. A change to it bumps REGISTER_REPORT_PARSER_VERSION, as a change of the holder key does.

The function refuses a name it can't be sure of: one with a legal form, dotted or not, or another word no person's name holds; one with names joined by a word, a mark or numbers; and one with a comma, unless what follows is titles or degrees, so a name printed surname first is listed and not drawn. A wrong yes draws a company or two people as one person across stocks, which a reader can't see; a wrong no still lists the row. A company whose name says so nowhere (BATA's `BAFIN`) reads as a person, as nothing in the report tells it apart.

Splitting a cell that names several people was the alternative, and the spec leaves it out: the report doesn't say how. Computing the answer on read was another, and SQL can't.

Sites:

- `apps/dashboard/src/server/holdings/investor-harbor-owners.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-reported.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-search-list.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-undrawn.ts`
- `apps/dashboard/src/server/holdings/names-one-person.ts`
- `apps/dashboard/src/server/register-reports/store.ts`

Source: apinrdw/kumora#835, apinrdw/kumora#848
