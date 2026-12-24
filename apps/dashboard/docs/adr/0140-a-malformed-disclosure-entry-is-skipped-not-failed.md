# A malformed disclosure entry is skipped, not failed

A disclosure run fails only when IDX's list of a recent day can't be read (an older day's is left for the next run, ADR 0138): a page that doesn't answer 2xx, isn't JSON, is over its byte cap or no longer matches the listing's shape. One entry that the archive can't take as it stands is skipped instead, and the rest of its day is stored. A reply whose `Id2` isn't a publish time, a number and the language's suffix, or whose key is over its length cap, has no disclosure key (ADR 0136), so the whole reply is skipped. So is one whose `Id2` is null. On 23 December 2026, seconds after it published a batch, IDX listed an entry whose `Id2` was there but not text, so most likely null, and the next run, 15 minutes later, read the list whole. That one entry failed the whole run, the only failure in 2,263 runs. A recent day is listed again by every run, so an entry IDX fills in later is stored then. An attachment whose `FullSavePath` isn't a URL, or whose path is over its length cap, is skipped, and its version is still stored with the reply exactly as IDX sent it. A reply's size alone skips nothing: it goes to the bucket, never into a step result, and the page's byte cap bounds it. The run counts what it skipped, keeps why for the first few on its record, and ends partial, so the admin page shows them.

A skipped entry doesn't wait (ADR 0142), so its day can still be complete, and once it is no run lists it again: what was skipped is never stored. Keeping the day incomplete was the alternative, but backfill takes incomplete days up again, so every run that reached the day would list it again for an entry IDX keeps listing the same way. A reply with no `Id2` field, or one that is neither text nor null, still fails the page: if IDX renamed the field, skipping would complete days with nothing stored. A null `FullSavePath` fails it too: a stored version is never read again, so skipping the attachment alone would lose it. Failing the run was the first design, and since backfill then took the oldest incomplete day first (ADR 0138), every later run failed on it.

Sites:

- `apps/dashboard/src/server/disclosures/listing.ts`
- `apps/dashboard/src/server/disclosures/archive-run.ts`

Source: apinrdw/kumora#715
