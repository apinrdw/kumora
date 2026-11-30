# e2e on a built app

The Playwright suite runs against the Test stage's dev servers (`bun alchemy dev`), not a built dashboard and web app.

## Why this is out of scope

The dev server's cost is bounded, and the limits now fit it. A fresh browser context loads about 450 unbundled modules, 4.5 to 5.3 s on a slow CI runner. At Playwright's 5 s assertion limit that turned e2e red on #778, #779, #787 and #788. CI's assertions have 10 s since #787, and the five e2e runs that finished after it had no cold-page failure.

Serving a build would have to keep what the suite takes from `alchemy dev`: local D1s reset per run and seeded by file, Durable Objects, R2, `.eml` files and the Test clock. A quick search of the vendored Alchemy's Vite code found no option to serve a build locally, so it would be a second way to run the Test stage, and each CI job would pay for a build.

Revisit when cold pages turn e2e red at the 10 s limit, or when Alchemy can serve a build locally with the same stores.

## Prior requests

- #804: "Run e2e against a built app instead of the dev server"
