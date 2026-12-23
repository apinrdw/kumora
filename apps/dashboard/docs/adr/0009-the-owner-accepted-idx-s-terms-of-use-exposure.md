# The owner accepted IDX's terms-of-use exposure

IDX's terms of use forbid reading its site by automated means without its consent. The owner accepted that exposure for the shareholding archive's cron, and on 2026-11-16 for the sector cron. The Special Monitoring Board cron reads the same site the same way, once a day, under the same acceptance. On 2026-11-26 the owner accepted it for the disclosure cron, which reads IDX's disclosure list and attachments every 15 minutes (spec apinrdw/kumora#715). On 2026-12-01 the owner accepted it for the profile snapshot cron, which reads the company profile detail of every listed code once a week, about 950 requests a run (spec apinrdw/kumora#835). On 2026-12-23 the owner accepted it for the corporate-action check cron, which reads IDX's day summary (GetStockSummary) of each cum date and ex-date the Day close store lacks, each date once, at most 100 a night, a second apart (issue apinrdw/kumora#1118). That run and the profile snapshot run space their requests at least a second apart and end at once when IDX answers 403 or 429, or Cloudflare shows a challenge: it never works round a block.

Sites:

- `apps/dashboard/src/server/corporate-actions/cron.ts`
- `apps/dashboard/src/server/corporate-actions/idx-check.ts`
- `apps/dashboard/src/server/corporate-actions/schedule.ts`
- `apps/dashboard/src/server/sectors/schedule.ts`
- `apps/dashboard/src/server/special-board/schedule.ts`
- `apps/dashboard/src/server/disclosures/schedule.ts`
- `apps/dashboard/src/server/profile-snapshots/profile.ts`
- `apps/dashboard/src/server/profile-snapshots/schedule.ts`
- `apps/dashboard/src/server/profile-snapshots/snapshot-run.ts`

Source: apinrdw/kumora#410, apinrdw/kumora#416, apinrdw/kumora#427, apinrdw/kumora#517, apinrdw/kumora#715, apinrdw/kumora#717, apinrdw/kumora#835, apinrdw/kumora#839, apinrdw/kumora#1118
