# How well xAI's Grok reads ownership changes

Research for [#1102](https://github.com/apinrdw/kumora/issues/1102), part of [#1099](https://github.com/apinrdw/kumora/issues/1099). Source: IDX disclosures only, as Kumora's disclosure archive stores them from IDX's Keterbukaan Informasi. This is not KSEI's own daily list of holders above 5%, which is a separate source. Run on 2026-12-23 from the owner's machine, with xAI's Responses API and production's disclosure archive (read-only `SELECT`s, files from `www.idx.id`). "Measured" marks what I counted. Everything else is what xAI's model list or the filings say.

## Answer

- **`grok-4.3` read all 32 sampled filings right, in both input modes** (measured). The cheaper `grok-4.20-0309-non-reasoning` missed 2 of 64. One of those misses is the worst kind: it silently "corrected" a filer's typo, and its corrected numbers add up, so no rule can catch it.
- **Proposed model: `grok-4.3`.** It is the cheapest model that passed: $1.25 per million input tokens and $2.50 per million output, the same list price as `grok-4.20`. `grok-4.7` passed too, at 3–4× the cost and about 2× the time.
- **Proposed input mode: our PDF reader's text, with the PDF itself when the reader finds no text** (the owner chose the PDF always). Text costs $0.0041 a filing and the PDF $0.0075 (measured, `grok-4.3`). xAI reads PDFs itself, scans included, by running its own document search on the file. So sending text instead is a saving, not a workaround.
- **Cost: about $2 a month, and about $50 for all of history** at today's volume: ~430 a month, a median of 12 a day, at most 92 in one day, and 10,463 in history (measured).
- **Proposed daily cap: $1** (the owner chose $3). See [The daily cap](#the-daily-cap). It is not ~2× a usual day ($0.12), because that would take years to read history.
- **Three findings change what #1105 builds:**
  - **Every AKSes-form file is stored with `is_main = 0`.** The shared main-attachment query (`mainAttachments` in `apps/dashboard/src/server/disclosures/disclosure-index.ts`) only takes `is_main = 1`, so a parse run that reuses it would skip every ownership change since December 2025.
  - **4 of the 16 company-filed filings keep their figures only in a second attachment**, behind a cover letter, and 3 of those 4 are scans. 3 of the 4 are from 2026. Grok read all 4 second attachments from the PDF.
  - **3 of 32 filings don't add up as filed:** a typo, more shares sold than held, and an off-by-218. The rule that such an answer is a failure of that disclosure (ADR 0196, in #1107) would fail about 9% of them through the filer's fault, not Grok's.

## The sample

Measured: 32 disclosures drawn at random (seed 1102) from 1,500 ownership changes, spread over the years, 16 filed each way ([sample.csv](sample.csv)):

- **EREP (company-filed):** the company files through IDX's e-reporting system. The main file is IDX's generated form, and the letter or scan follows as further attachments. It was the only way until November 2025, and still brings a few filings a month.
- **AKSes (holder-filed, December 2025 on):** the holder files through AKSes, KSEI's reporting service, and IDX publishes it as the disclosure: one generated PDF, in Indonesian then English, under IDX's `From_KSEI` path.

| Month range       | Disclosures | AKSes files | EREP files |
| ----------------- | ----------: | ----------: | ---------: |
| 2023-10 – 2025-10 |       6,144 |           0 |     13,642 |
| 2025-11           |         235 |           9 |        504 |
| 2025-12 – 2026-12 |       4,084 |       3,972 |        244 |

These are titles matched by the ownership-change rules of [#1100](https://github.com/apinrdw/kumora/issues/1100). Other layouts showed up among the company-filed ones: an IDX exchange announcement, a share registrar's letter, and a company's material-fact cover over a holder's letter.

Each filing's main file was read, as the parse run would read it. The four whose main file holds no figures were then read again from their second attachment.

## The hand-checked answers

[answers.json](answers.json) holds, for each filing:

- the holder;
- shares and percentages before and after;
- how many transactions, their total shares and their kinds;
- the first transaction's date and price.

Addresses and phone numbers are left out. Holder names are the filings' own, as IDX publishes them.

How they were checked:

- **22 filings:** their own figures add up: before ± traded = after.
- **The other 10**, read by eye:
  - **TRIS:** a 1,000,000,000-share transfer out ("Pengalihan").
  - **ASRI:** a 342,987,900-share repo, as "other".
  - **BBKP:** a third template, `label: value`.
  - **BJTM:** shows 4,615 shares traded where before and after differ by 461,500.
  - **KETR:** 37 sales totalling 77,709,400 shares by a holder of 64,425,000.
  - **DEWA:** a 300,000,000-share repo where the totals differ by 300,000,218.
  - **HMSP, ASHA, SMGR, BTPS:** the main file names no figures.

The two machine-made forms are regular enough that a ~100-line rule reader ([forms.py.txt](forms.py.txt)) wrote the first draft of these answers. It is not scored against Grok, because the answers started from it.

## Scores

Measured, 32 filings, one call each per model and input mode ([score.py.txt](score.py.txt)). A reply is correct when every hand-checked field matches. For the four filings without figures, it is correct only if it states none.

| Model                          | Mode | Correct | Rules flagged | Wrong, unflagged | $ per filing | Median s | Max s |
| ------------------------------ | ---- | ------: | ------------: | ---------------: | -----------: | -------: | ----: |
| `grok-4.20-0309-non-reasoning` | PDF  |  30/32¹ |             3 |                1 |       0.0482 |      6.8 |  18.1 |
| `grok-4.20-0309-non-reasoning` | text |   31/32 |             2 |                1 |       0.0025 |      1.3 |   7.5 |
| `grok-4.3`                     | PDF  |   32/32 |             3 |                0 |       0.0075 |      9.6 |  30.1 |
| `grok-4.3`                     | text |   32/32 |             3 |                0 |       0.0041 |      7.6 |  22.8 |
| `grok-4.7`                     | PDF  |   32/32 |             3 |                0 |       0.0215 |     14.0 |  61.8 |
| `grok-4.7`                     | text |   32/32 |             3 |                0 |       0.0144 |     13.3 | 130.9 |

¹ One reply, HMSP's, didn't come within the probe's 300-second timeout. In an earlier 8-filing smoke run, `grok-4.7` timed out once on text too.

- **"Rules flagged" is the three filings that don't add up as filed** (BJTM, KETR, DEWA), flagged by the plain rules: before + bought − sold, give or take the "other" transactions, equals after, and every date is real. A model that flags fewer has changed what the filing says.
- **`grok-4.20` misreads:**
  - **BJTM (text):** it answered 461,500 shares, the number that adds up, where the filing says 4,615. No rule notices, because its answer adds up.
  - **CYBR (PDF):** it read the price Rp1.090 as 1.09.
- **Second attachments,** `grok-4.3` from the PDF: all four read right.
  - **BTPS** (a scan): 137,900 → 139,400 shares, 1,500 received as pay at Rp985.
  - **HMSP** (a registrar's scan): 250 shares inherited.
  - **ASHA** (a scan): 11% → 7%.
  - **SMGR:** both sides of the state's transfer of 34,570,229 shares.
  - Our PDF reader found only 50 characters in SMGR's file, where `pdftotext` finds 20,000.
  - Grok gave HMSP's letter date as the transaction date. The letter gives none.
- **PDF input costs more because xAI searches the file.** `grok-4.20` ran 5 document-search calls on a 4-page form in the smoke run. `grok-4.3` used ~4,900 input tokens on a PDF against ~1,900 on text (measured averages).

## Cost and volume

Measured from production on 2026-12-23:

- **Per month:** 210–430 ownership changes in 2026; 430 in November.
- **Per day:** since 2025-12-01 there are 313 days with any; their median is 12, the 90th percentile 23, and the most 92 (2026-06-02).
- **History:** 10,463 disclosures.

With `grok-4.3`, text where our reader finds it and the PDF otherwise:

| Load        | Filings |  Cost |
| ----------- | ------: | ----: |
| Usual day   |      12 | $0.06 |
| Busiest day |      92 | $0.69 |
| A month     |    ~430 |   ~$2 |
| All history |  10,463 |  ~$50 |

## The daily cap

The ~2× a usual day the ticket suggests is $0.12. It covers new filings, but leaves about $0.06 a day for history and for re-reads after a model or prompt change. That is ~12 filings a day, and over two years to read history.

**Proposed: $1 a day.**

- It is ~1.5× the busiest day ever.
- A usual day leaves ~$0.94 for history, ~200 filings a day, so history takes ~2 months.
- A busy day past the cap waits for the next run, as ADR 0196 has it for xAI being down.

## Prompt and output shape

As sent ([probe.py.txt](probe.py.txt)), with `store: false` and a strict JSON schema: one report per holder, each with its transactions.

> This is an Indonesian report of ownership or change of ownership of a listed company's shares (POJK 4/2024). Extract every holder it reports and each transaction. Numbers use Indonesian format: '.' groups thousands and ',' is the decimal mark; answer plain numbers (shares as a count, percentages as e.g. 3.44 for 3,44%). Pembelian = buy, Penjualan = sell, anything else = other. Langsung = direct, Tidak Langsung = indirect. Use null for anything the filing does not state; never guess. The filing may repeat the same report in English: report each holder once.

Each transaction has: kind (buy, sell or other), direct or indirect, shares, price in rupiah, date, and purpose. The schema doesn't say which way an "other" transaction moves the holding. A parse run that checks the shares needs that direction, or must allow either.

## The owner's decisions

Settled on 2026-12-23, and written into ADR 0196:

- **Model and input:** `grok-4.3`, always sent the PDF itself, not our reader's text. Every ownership-change attachment in history is a PDF: 18,371 files over 10,463 disclosures (measured). At $0.0075 a filing that is ~$3.5 a month, and ~$80 for history.
- **Daily cap: $3.** A usual day spends ~$0.09, so history is read in about four weeks.
- **Filings that don't add up** keep their rows, marked as not adding up, rather than failing the disclosure.
- **Other attachments are read** when the main file holds no figures.

## Workers AI instead of xAI

Run the same day, after the owner learned xAI's API is paid from credits, not from the SuperGrok plan ([cfprobe.py.txt](cfprobe.py.txt), [replies-workers-ai/](replies-workers-ai/)). Workers AI runs on Kumora's own Cloudflare account. It bills in neurons, $0.011 per 1,000, with 10,000 free a day. Its text models take text only, so these runs got our PDF reader's text. The prompt gained one sentence, "Answer every date as YYYY-MM-DD.", because these models ignored the schema's date hint.

Measured, 32 filings:

| Model                      | Correct | Errors | Rules flagged | Wrong, unflagged | $ per filing | Median s |
| -------------------------- | ------: | -----: | ------------: | ---------------: | -----------: | -------: |
| `@cf/openai/gpt-oss-120b`  |   29/32 |      0 |             4 |                2 |       0.0012 |      7.1 |
| `deepseek-v4.1-flash-1214` |   27/32 |      2 |             2 |                2 |       0.0050 |     28.9 |
| `mistral-small-3.1-24b`    |   25/32 |      6 |             3 |                1 |       0.0008 |      3.8 |
| `gpt-oss-20b`              |   24/32 |      0 |             3 |                8 |       0.0006 |      4.1 |
| `llama-4-scout-17b-16e`    |   23/32 |      2 |             2 |                6 |       0.0005 |     41.2 |

- **`gpt-oss-120b` is the best of them.** It used ~107 neurons a filing on average and 412 at most, so the free allowance covers ~90 filings a day.
- **Its three misses:**
  - MCAS's price Rp3.602 read as 3.602;
  - ASRI's repo marked a buy;
  - CYBR's purchase marked a sale, which the rules flag.
- **Ruled out:**
  - `qwen3.8-27b`, `gemma-4-26b` and `glm-4.7-flash` timed out or took 40–150 seconds in the first, cut-short run.
  - Gemma and GLM also wrote dates as they appear in the filing.
- **Scans can't be read on Workers AI.**
  - `toMarkdown` gives only a scanned PDF's metadata.
  - `llama-4-scout`'s image input read HMSP's page only in part, as broken JSON.
  - A scan's text can also sit in fax-compressed (CCITT) layers that a Worker can't decode.

### The owner's decision, replacing the one above

**Read the two machine-made forms by plain rules, and only other layouts with `@cf/openai/gpt-oss-120b`.**

- **The forms:** AKSes, and IDX's e-reporting form. Between them they are nearly every filing.
- **Why rules:** a rule reader ([forms.py.txt](forms.py.txt)) drafted 30 of the 32 answers.
- **What reaches the model:** our reader's text, never the PDF.
- **Scans** are listed as failed.
- **xAI is not used.**

## Files

- [sample.csv](sample.csv): the 32 disclosures, every attachment, which is main.
- [answers.json](answers.json): the hand-checked answers.
- [replies-workers-ai/](replies-workers-ai/): the Workers AI replies, in the same shape. [cfprobe.py.txt](cfprobe.py.txt) ran them: `python3 -I cfprobe.py <files-dir> <out-dir> <model>...`, with wrangler's login.
- [replies/](replies/): each reply, trimmed to its text, usage and time. `<id>.<model>.<mode>.json` is a main file; `<id>-2.grok-4.3.file.json` is a second attachment. They are kept for the parse run's fake xAI.
- [probe.py.txt](probe.py.txt): `python3 -I probe.py <key-file> <files-dir> <out-dir> <model>...`. It reads `<id>-1.pdf` and `<id>-1.reader.txt` and skips replies already kept.
- [extract-text.mts.txt](extract-text.mts.txt): `node extract-text.mts <repo-root> <pdf>...`, our PDF reader's text of each file.
- [score.py.txt](score.py.txt): `python3 -I score.py <replies-dir> answers.json [--rows]`.
- [forms.py.txt](forms.py.txt): the rule reader that drafted the answers.

The files themselves are on `www.idx.id` at each row's `path`, and in the archive's bucket.
