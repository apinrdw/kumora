---
Status: proposed
Sites: none
---

# Each parsed category has a parse run of its own

A disclosure category with a parser is read by a parse run of its own, as the register report is by the register-report parse run: its own schedule, progress, outcome and run log entries, recorded and claimed in ArchiveDb like every run. An admin turns parsing on or off per category on the disclosures page; off, its scheduled run doesn't start and an admin can't start it, and what it read stays. The register report starts on, so nothing changes for it; a category whose parser ships later starts off. One disclosure parse run handing each disclosure to its category's parser was the alternative: it would share one outcome, so one category's failing files would make every category partial, and one category's backlog would hold up the others' new disclosures within one run's budget.

Source: none
