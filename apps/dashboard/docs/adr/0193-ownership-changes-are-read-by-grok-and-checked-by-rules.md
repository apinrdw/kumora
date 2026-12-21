---
Status: proposed
Sites: none
---

# Ownership changes are read by Grok and checked by rules

Ownership changes come from many companies in many layouts, some likely scanned, which the hand-written PDF reader refuses (it covers IDX's two generators only, `src/server/holdings/pdf.ts`). So the ownership-change parse run sends each one to xAI's Grok for its rows, and plain rules check every answer: shares before plus or minus those traded equal those after, each percentage matches its shares, and its dates fall in range. An answer that fails them is a parse failure; xAI being down, slow or refusing is not, and leaves the disclosure for the next run, the run partial. The file goes to xAI as it is if a probe of real filings shows its file input reads them; otherwise our PDF reader's text goes instead, and a file it refuses fails. The model is the cheapest that passed the probe's hand-checked sample, and the model and prompt together are the parser version: a new one reads every ownership change again, a bounded number a run and new disclosures first, under a daily spend cap set from the probe. Only Production calls xAI, with its key from Infisical (ADR 0007); other stages and tests answer from recorded replies. Categories stay decided by rules (ADR 0191), and register reports keep their hand-written parser, which reads them well. Writing a parser per layout was the alternative, and the layouts are too many to keep up with.

Source: none
