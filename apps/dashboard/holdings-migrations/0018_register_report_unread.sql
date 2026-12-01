-- A stock's register reports that couldn't be read, for its Holder map. Spec
-- apinrdw/kumora#835, user story 24.
CREATE INDEX register_report_read_failed_by_stock
ON register_report_read (stock_code, day) WHERE outcome = 'failed';
