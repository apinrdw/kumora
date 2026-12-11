# The relay renews the Stockbit sign-in and writes its cookies

A Google sign-in to Stockbit ends 24 h after it starts: its access token and the page's `sb_is_social_logged_in` flag expire together, and the page signs itself out though its refresh token lasts 7 days. A reload renews nothing. So the relay is Stockbit's only renewer. While the streaming window is closed, before the access token would expire during the next window or within the hour (as over a weekend), it sends the refresh token as a Bearer to `exodus.stockbit.com/login/refresh`, writes the new pair into the tab's own `sb_social_*` cookies with `chrome.cookies`, moves the flag's expiry to the new access token's, then reloads the tab.

A refresh retires both old tokens at once, and the page refreshes on its own on a 401 with whatever its cookies hold, so whichever refreshes second is signed out. Writing the pair into the cookies before the page next calls is what keeps the two from racing. The live test of 2026-12-11 showed each step: a refresh, the page then signed out with the retired cookie, and a refresh whose pair was written into the cookies before the page opened kept it signed in.

This supersedes the rule in `docs/research/stockbit-live-data.md` §2 and §4 that the extension never calls `/login/refresh`, which assumed the web app keeps the session alive on its own.

Considered: renewing nothing and warning the owner to sign in each day before 08:40, which keeps the old rule but loses the Stockbit feed whenever the owner misses a day.

Sites:

- `apps/extension/src/worker/stockbit-renewal.ts`

Source: apinrdw/kumora#959
