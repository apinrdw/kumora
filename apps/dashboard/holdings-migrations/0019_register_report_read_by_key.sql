-- A run asks for the reads of a page of disclosure keys
-- (src/server/register-reports/store.ts), never of days. Spec
-- apinrdw/kumora#835, its code review.
DROP INDEX register_report_read_by_day;
