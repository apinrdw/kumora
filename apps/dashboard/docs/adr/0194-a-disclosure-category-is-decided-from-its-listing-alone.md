---
Status: proposed
Sites: none
---

# A disclosure category is decided from its listing alone

Every disclosure gets exactly one disclosure category from the dashboard's own fixed list, or Uncategorized, so an admin can choose which categories to parse. The category is decided by rules over the Indonesian version's title and IDX form id, never from its files: IDX's form id alone can't be the category, since it spreads register reports over `10000` and `11000` and carries other titles under one form (ADR 0153), and opening the files to decide would mean reading every main attachment, ~12,000 a month, plus the ~269k stored since July 2023. An English-only disclosure is Uncategorized until its Indonesian version is stored. The rules carry a version: disclosure runs categorize each disclosure as they store it and, after the version changes, re-categorize a bounded batch of the stored ones each run, and the disclosure status is waiting until none is on old rules. The fields backfill reaches every stored disclosure first, read back from the bucket (ADR 0137), so categorizing is a pass over the index alone.

The few disclosures filed under the wrong title, such as the ~5 register reports a month titled otherwise, keep the category their listing gives. A category's rules may name possible titles in other categories, and its parser reads those too and keeps one only when the file proves it, as `MAY_BE_REGISTER_REPORT` does (ADR 0153). Letting a parser re-categorize what it proves was the alternative; it makes the category depend on which parsers are on, so turning one off would change other categories' counts.

Source: none
