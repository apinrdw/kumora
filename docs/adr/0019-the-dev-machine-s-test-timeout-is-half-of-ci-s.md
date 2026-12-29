# The dev machine's test timeout is half of CI's

CI runs a test slower than the dev machine at rest, so the dev machine's test timeout is half of CI's 5 s. It took about twice as long on the 2-core runner of the time, and takes 1.3 to 1.7 times as long on today's 4 cores (five of the dashboard's slowest files, 29 December 2026). Spec apinrdw/kumora#244's Ajaib walk tests took about 3 s locally and passed, even under `taskset -c 0,1`, then timed out on CI. A test that is slow on purpose sets its own timeout, and turbo passes the CI variable through to tests.

The full runs, `vp run check:test` and `vp run test`, use CI's 5 s on the dev machine too. They run every workspace's suite at once, often beside other sessions' checks, and there the machine is no faster than CI: on 26 December 2026, at least 10 full checks for specs #1165, #1171 and #1177 failed at 2.5 s on tests their branches hadn't touched. A direct `vitest run <file>` in a workspace keeps 2.5 s, which is where a new slow test shows. A test that takes between 2.5 and 5 s in a full run may still fail first on CI.

Sites:

- `vitest.timeout.mts`
- `turbo.json`

Source: apinrdw/kumora#244
