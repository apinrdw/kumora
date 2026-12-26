# The dev machine's test timeout is half of CI's

CI's 2 cores run a test about twice as slow as the dev machine, so the dev machine's test timeout is half of CI's 5 s. Spec apinrdw/kumora#244's Ajaib walk tests took about 3 s locally and passed, even under `taskset -c 0,1`, then timed out on CI. A test that is slow on purpose sets its own timeout, and turbo passes the CI variable through to tests.

The full check, `vp run check:test`, uses CI's 5 s on the dev machine too. It runs every suite at once, often beside other sessions' checks, and there the machine is no faster than CI: on 26 December 2026, at least 10 full checks for specs #1165, #1171 and #1177 failed at 2.5 s on tests their branches hadn't touched. A direct `vitest run <file>` keeps 2.5 s, which is where a new slow test shows. A test that takes between 2.5 and 5 s in the full check may still fail first on CI.

Sites:

- `vitest.timeout.mts`

Source: apinrdw/kumora#244
