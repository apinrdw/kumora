# Deploy runbook

The one-time and yearly steps a human does for the Alchemy deploys. Agents skip this file, but for "To release" under "Staging as the release gate" when the owner asks for a Release. The code side is in `packages/deploy` and `.github/workflows/teardown-preview.yml`; the stage names are defined in `packages/deploy/GLOSSARY.md`.

## Staging as the release gate

PRs land on `staging`, and `main` moves only by a published Release or a Hotfix (`packages/deploy/GLOSSARY.md`).

### To release

Any `staging` commit that Production lacks is up for release once its CI and e2e pass. No PR comes before the tag.

1. Pick the commit, usually `staging`'s head, and check that Staging has run it: both of its Workers Builds checks passed. Then list what it ships, which is everything `main` lacks:

   ```sh
   git fetch origin --tags
   commit=$(git rev-parse origin/staging)
   git tag --merged origin/main --sort=-v:refname | head -1
   git log --first-parent --format='%h %s: %b' origin/main..$commit
   git diff --name-status origin/main $commit -- ':(glob)apps/*/*migrations/**'
   git diff origin/main $commit -- apps/extension/package.json
   ```

   They print Production's Release tag, the merged PRs, the D1 migrations and, when it changed, the relay extension's version.

2. Write the top of the Release notes from that list, in a file outside the checkout. The repo is public, so put nothing private in it:
   - **Ships:** each PR's change in a few words, with its number.
   - **Migrations:** each new D1 migration, its database and what it changes, or "none". A migration is a one-way door: name the PR it was approved with.
   - **Publish:** after 16:35 WIB, or at any hour when today is no trading day (section 9).
   - **Afterwards:** what has to wait until Production runs it, such as loading a new relay extension, or "nothing".
3. Push a Release tag on the commit. Its version is above every Release tag's on `main` or under that commit, usually Production's next patch, and its date is today in WIB. A commit takes one Release tag: to change a tag that was never released, delete it first (`git push origin :refs/tags/<tag>`).
4. Wait for that tag's `release.yml` run to pass (it waits for the commit's CI and e2e on `staging`). At the time the notes give, publish a GitHub Release on the existing tag, with the notes above GitHub's own list of PRs.
5. Wait for the Release's own run to pass. It is green once both apps' Production builds have deployed it.

```sh
git tag v0.7.91-20270102 <commit> && git push origin v0.7.91-20270102
gh release create v0.7.91-20270102 --verify-tag --generate-notes --notes-file <file>
```

On the web, Releases → Draft a new release does step 4: choose the existing tag, write the notes and publish. A draft or a pre-release does nothing.

`.github/workflows/release.yml` checks each tag with `scripts/release-tag.mts` and deletes one it refuses; its run log says why. A tag is refused when its version is not above those earlier ones or it is not dated today, when its commit is not on `staging`, has another Release tag or went out with an earlier Release, or when its commit's CI or e2e run on `staging` failed, was cancelled, never ran or outlasted the wait, and a new `-<N>` tag is refused. A Release is judged again, without the date; a refused one is deleted and its tag stays, deploying nothing. When a run fails with neither a refusal nor a list of apps without a passed build in its log, rerun it: until then a published Release may not have moved `main`. A rerun judges again and deletes what it refuses, so rerun a tag's run on the day it was pushed, and a Release's before `main` moves past its commit.

On a published Release, `release.yml` fast-forwards `main` to the tag, which Workers Builds deploys, then waits for both apps' builds. An app its log names at the end may still run its older version in Production, though the Release stays published. Look up that app's newest build on `main` in Cloudflare: GitHub's checks name no branch, and Staging built the same commit before.

- **It is of an older commit than the Release's:** none started for this one. Compare the connection's settings with section 4, "Workers Builds connections", then merge a change into `staging` that the connection's watch paths cover, and release that merge from step 1 of "To release". Publishing the same tag again, or a second tag on its commit, moves `main` nowhere, so it starts no build, and the second tag is refused.
- **It is of the Release's commit, or of a newer one, which brings the Release too:** Production has the Release once that build has passed. If it ended without passing, retry it: as observed 2026-12-24, a retry builds the same commit and gets a check run of its own. A commit that can't deploy needs its fix on `staging` and a new Release, or a Hotfix.

Retry no build older than that one, since it would put its commit back in Production. Once the newest has passed, rerun the run to turn it green, while `main` is still at its commit. The run of a Release published again on the commit `main` was at already can stay red, since it counts only the builds that started after the publishing.

`release.yml` refuses a Release while `main` holds a Hotfix that `staging` lacks: merge the open Sync PR, then push a new Release tag on that merge, with a higher version. A Hotfix gets no version or tag of its own: Production's Release version stays the last Release's until the next one. Publish after 16:35 WIB or on a non-trading day (section 9). Never open a `staging` into `main` PR: its merge commit would stop every later fast-forward.

### Settings the gate needs

- **A Sync needs a GitHub setting.** "Allow GitHub Actions to create and approve pull requests", under Settings → Actions → General → Workflow permissions, stays ticked: `sync-staging.yml` can't open a Sync without it. Check with `gh api repos/apinrdw/kumora/actions/permissions/workflow --jq .can_approve_pull_request_reviews`, which prints `true`.
- **An old clone needs its default branch moved.** Run `git remote set-head origin -a` in it. A clone keeps the default branch it was cloned with as `origin/HEAD`, and `fallow audit` compares a branch with no upstream, such as a T3 worktree's `t3/*`, against it. As observed 2026-11-14, after GitHub's default branch became `staging`, the main clone still pointed at `main`, so the commit gate audited `staging`'s unreleased commits as the branch's own. Check with `git symbolic-ref refs/remotes/origin/HEAD`, which prints `refs/remotes/origin/staging`.

## 1. Infisical project

- Project slug `kumora`, environments `prod` and `staging`. A `dev` environment also exists; it is unused and stays empty. Local dev (the Dev stage) reads `staging`, so don't put secrets in `dev`.
- `/` in each environment holds `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, with a separate token per environment.
- `/web` holds `DEPLOY_PROBE_SECRET`. `/dashboard` holds the dashboard's secrets: the Google client of step 10, and:
  - `ADMIN_EMAILS` in both `prod` and `staging`: the comma-separated emails that become admins once verified. The dashboard deploy, and `vp run dev` (which reads `staging`), fail without it. The Test stage reads it from the process environment instead (`apps/e2e/playwright.config.ts`). To change the list later, edit the value and redeploy the dashboard (values are read at deploy). An email added after its account was verified is a config admin from the deploy on, and its admin role is stored at its next sign-in or admin action. An email removed keeps its stored admin role, without the config-admin protections; demote it on `/admin/users` if it should be a member.
  - `INGEST_TOKEN` in both `prod` and `staging`: the relay's shared secret, a long random string (for example `openssl rand -base64 32`). The dashboard deploy, and `vp run dev`, fail without it. Paste each into the extension's options page for that Stage. Previews and Dev stages share `staging`'s. The Test stage reads it from the process environment (`apps/e2e/playwright.config.ts`). A deploy restarts every Durable Object and drops the relay's socket; during IDX hours that costs a reconnect and a backfill.
- Machine identity `kumora-workers-builds`: Universal Auth only, client secret with a 1-year TTL, project `kumora` role Viewer. Organization role **No Access**, set 2026-11-05 (it was Admin, which let every branch build manage the whole Infisical organization); the owner reported the next build succeeding.

## 2. Cloudflare API tokens

One token per Infisical environment, stored at `/` of that environment. A new token needs every permission its column names:

| Policy scope    | Permission                                                                                                         | `prod` | `staging` |
| --------------- | ------------------------------------------------------------------------------------------------------------------ | ------ | --------- |
| Entire Account  | Workers Scripts, Workers KV Storage, Workers R2 Storage, D1, Queues, Pages, Account Settings, Secrets Store: Write | yes    | yes       |
| Entire Account  | Workers Tail: Read                                                                                                 | yes    | yes       |
| Entire Account  | Turnstile Sites: Write                                                                                             | yes    | yes       |
| Entire Account  | Email Sending: Write                                                                                               | yes    | no        |
| Zone `pusat.ai` | Zone: Read                                                                                                         | yes    | no        |

The first two rows are Alchemy's 9-permission CI policy, with which deploy and destroy worked as observed 2026-11-05. `apps/dashboard/alchemy.run.ts` needs the rest: Production and Staging each create a Turnstile widget, and Production alone looks up the `pusat.ai` zone and owns its mail sending subdomain. A deploy fails without a permission it needs. Previews use `staging`'s token and need nothing more.

As observed 2026-11-07 on the token's edit-policy screen, Email Sending is an account-level permission that a zone-scoped policy doesn't offer, zone permissions appear only in a zone-scoped policy, and searching for "Turnstile" finds its group. The names above are Alchemy's (`src/ApiToken/PermissionGroups.ts` in `@alchemy.run/cloudflare`); the screen's own row names are unverified, and it may say Edit for Write.

As of 2026-11-05, both are **account** tokens (prefix `cfat_`) under Manage Account → Account API Tokens, and the earlier user tokens are deleted. Whether they carry a 1-year TTL is unconfirmed; give the next pair one. Each sits in `CLOUDFLARE_API_TOKEN` at `/` of its environment. Record the minimal scope here once it is measured.

## 3. State store

Bootstrapped once from a personal profile with `bun alchemy state bootstrap --backend cloudflare`. Its Worker is `alchemy-state-store`. Production, Staging and every Preview share it; Dev and Test stages keep local state in `.alchemy/`.

## 4. Workers Builds connections

One connection per app, each on a hand-made anchor Worker that Alchemy never deploys. Its check on GitHub is named after that Worker, and `scripts/production-builds.mts` looks for it by that name. As observed 2026-11-05, both deployed this spec's PR (#33) to its Preview, and `/probe` answered the `staging` hash prefix.

| Setting                                   | `kumora-web-builds`                                                                                           | `kumora-dashboard-builds`                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Status                                    | ✅ created and connected                                                                                      | ✅ created and connected                                         |
| Root directory                            | `apps/web`                                                                                                    | `apps/dashboard`                                                 |
| Watch paths                               | `apps/web/**`, `packages/**`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `package.json`, `.bun-version`         | `apps/dashboard/**`, `packages/**`, and the same four root files |
| Production branch                         | `main`                                                                                                        | `main`                                                           |
| Non-production branch builds              | on                                                                                                            | on                                                               |
| Deploy command                            | ✅ `bun ../../packages/deploy/src/deploy.ts web`                                                              | ✅ `bun ../../packages/deploy/src/deploy.ts dashboard`           |
| Version command (non-production branches) | ✅ same as the deploy command                                                                                 | ✅ same as the deploy command                                    |
| Build variables                           | `INFISICAL_CLIENT_ID`, `INFISICAL_CLIENT_SECRET` (secret), `BUN_VERSION` set to the version in `.bun-version` | the same                                                         |

The deploy command runs alchemy in-process, in the same `bun` process, and prints the same progress lines the alchemy CLI did. It reads `WORKERS_CI_BRANCH` (set by Workers Builds) and the two Infisical build variables; a missing or empty one fails the build with a `ConfigError` naming it. Every failure prints to stderr and exits 1.

As observed 2026-11-05 in the dashboard's Build configuration panel, the preview command is the field named **Version command**, beside Build command, Deploy command and Root directory. Leave the build command empty: as observed 2026-11-05, Workers Builds already runs `pnpm install --frozen-lockfile` at the repo root before the deploy command, with pnpm at the root `packageManager` version through Corepack, and installs no vp (ADR-0021). `BUN_VERSION` must match `.bun-version`; change both together.

Node comes from `.node-version` at the repo root, so set no `NODE_VERSION` build variable (ADR-0034). As observed 2026-12-31, both connections built on the Node that file named.

The four root files in Watch paths are every app's dependency inputs, so a lockfile or catalog change alone still deploys. Nothing in the repo sets or checks the watch paths, so after editing a connection's settings, compare its include list with this table. As observed 2026-11-11, `kumora-dashboard-builds` listed `apps/web/**` in place of `apps/dashboard/**`, so pushes to `main` that touched only the dashboard built nothing, while branch pushes still built; the owner corrected it the same day. The owner set the four root files on both connections on 2026-11-05 as a comma-separated list; the first dependency-only commit is what confirms the field took them. As observed 2027-01-01 on GitHub's checks, both connections built every `staging` merge, one that touched only docs too (#1493), so the lists in force are wider than this table. With the table's lists, a Release that touches none of an app's paths would start no build of it, and its run would end red naming that app.

## 5. GitHub teardown identity

1. In Infisical, create machine identity `kumora-github-teardown`, separate from `kumora-workers-builds`, with organization role **No Access** (as observed 2026-11-05, the roles offered are Admin, Member and No Access). Add the **OIDC Auth** method. As observed 2026-11-05 in its Add Auth Method form (Configuration: Custom Configuration), set OIDC Discovery URL and Issuer both to `https://token.actions.githubusercontent.com`, Audiences to `https://github.com/apinrdw` (GitHub's default, since the job requests none), and Access Token TTL and Max TTL to `1800` (the destroy job times out at 15 minutes, the sweep job at 25). Leave Subject empty and use **Add Claims** for `repository` = `apinrdw/kumora`: a closed PR's token has subject `repo:apinrdw/kumora:pull_request` and a deleted branch's has `repo:apinrdw/kumora:ref:refs/heads/main`, and as observed 2026-11-05 Infisical rejected the subject `repo:apinrdw/kumora:*` with "OIDC subject not allowed". The Add Claims form itself is unverified.
2. Add it to project `kumora` as **Viewer**. As observed 2026-11-05, this setup destroyed PR #33's two Preview Workers when the PR closed. As observed 2026-11-05, roles limited to one environment need custom roles, which are a paid Infisical feature, so it can read `prod` too. This is an accepted risk, like the Workers Builds identity's; revisit with a paid plan or outside contributors.
3. In GitHub, Settings → Secrets and variables → Actions → **Variables** (an unverified path), add `INFISICAL_TEARDOWN_IDENTITY_ID` with the identity's ID. It is a variable, not a secret: the ID alone grants nothing.

## 6. Developer profiles

Each developer runs, from either app's folder:

```sh
bun alchemy profile edit --add Cloudflare
bun alchemy profile edit --add Infisical
```

`vp run dev` then runs both apps on the developer's Dev stage, with secrets from Infisical `staging`.

## 7. Yearly rotation

- The `kumora-workers-builds` Universal Auth client secret: create a new one in Infisical, paste it into `INFISICAL_CLIENT_SECRET` on **both** anchor Workers, then revoke the old one.
- Both Cloudflare tokens (step 2): rotate in Cloudflare and update them in Infisical only. The next deploy of each stage picks them up.

## 8. Checking a stage

```sh
curl https://<worker-name>.kumora.workers.dev/probe
```

The Worker name is `kumora-<app>` for Production and `kumora-<app>-<stage>` otherwise; `bun packages/deploy/src/teardown.ts stage <branch>` prints a branch's Preview stage. The answer must show `"secretPresent": true`, and `secretSha256Prefix` must equal the first 12 hex digits (`SHA256_PREFIX_LENGTH` in `apps/web/src/server/probe.ts`) of the SHA-256 of the `DEPLOY_PROBE_SECRET` in that Stage's Infisical environment:

```sh
printf '%s' "$value" | sha256sum | cut -c1-12
```

## 9. Dashboard auth mail

The dashboard sends verification mail from `no-reply@mailer.pusat.ai` through Cloudflare Email Sending. Production alone owns the `mailer.pusat.ai` sending subdomain (`apps/dashboard/alchemy.run.ts`); every other stage only binds to it.

1. **Publish a Release after 16:35 WIB or on a non-trading day.** The deploy restarts Market Ocean, which drops every open viewer socket and moves open tabs to sign-in; outside IDX hours that cuts no live viewer or tape (spec apinrdw/kumora#80, "Rollout").
2. Check by hand on a Preview: sign up with an address you can read through `POST <stage URL>/api/auth/sign-up/email`, where the stage URL is the one `stageUrl` in `packages/deploy/src/target.ts` builds for the Preview, with body `{"email":"…","password":"…","name":"…"}`, an `Origin` header of the same stage URL, and an `x-captcha-response: XXXX.DUMMY.TOKEN.XXXX` header (a Preview uses Turnstile's always-pass test keys, which accept any token), receive the mail, and open its link. It must redirect to `/`.

## 10. Google sign-in

Production and Staging offer Continue with Google; Previews, Dev and Test stages never do (`isReleaseStage` in `packages/deploy/src/target.ts`, used by `apps/dashboard/alchemy.run.ts`). On those two stages `apps/dashboard/alchemy.run.ts` reads the client from Infisical, so their deploys fail until the values exist.

1. In Google Cloud Console, both stages share one OAuth client of type Web application. Its Authorized redirect URIs hold both of these (the console's type and field names are unverified, not yet observed), each built from the stage's URL, `stageUrl` in `packages/deploy/src/target.ts`:
   - `https://kumora-dashboard.kumora.workers.dev/api/auth/callback/google`
   - `https://kumora-dashboard-staging.kumora.workers.dev/api/auth/callback/google`

2. In Infisical project `kumora`, `/dashboard` of **both** `prod` and `staging` holds that client's `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
3. Check by hand on Staging: sign in with Google on a new Google address (it lands signed in and verified), then on the email of a verified password account (it links, and both sign-ins work), then on the email of an unverified password account (it returns to sign-in with "Sign in with your password and verify your email first."). Check that a Preview's sign-in page shows no Google button.

## 11. Dashboard Turnstile

Create account and Send reset link carry a Turnstile widget. Production and Staging each own one, a `Cloudflare.Turnstile.Widget` for their own workers.dev hostname in `apps/dashboard/alchemy.run.ts`; Previews, Dev and Test stages use Cloudflare's always-pass test keys and own none.

After each deploy, list the account's widgets with the stage's token: `curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/challenges/widgets"` must list the stage's hostname under a widget's `domains`. Then check that Create account on that stage shows the widget.

The auth routes are also rate-limited per client IP in the stage's D1 (sign-in 10 per minute, sign-up 5 per hour, resend verification, reset request, change of email and delete link 3 per hour), and each address gets at most 5 auth mails a day. Nothing to set up: the tables come with the D1 migrations.

## 12. The relay extension

Market Ocean's feed comes from `apps/extension`, loaded unpacked in the owner's Chrome. It is never published or deployed.

1. Run `vp run --filter extension build`. It writes `apps/extension/dist`, with Production's dashboard URL baked in.
2. In `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and pick `apps/extension/dist`. After each rebuild, press the extension's reload button, then reload the Stockbit and Ajaib tabs.
3. Open the extension's options page. Paste Production's `INGEST_TOKEN` (step 1). To relay to Staging, a Preview or a Dev stage as well, set the extra target's URL and `staging`'s token. Each target's state shows under **Now**, first on the page; "Connected" means its ingest socket is open.
4. Keep a signed-in `stockbit.com` tab and a signed-in `trade.ajaib.co.id` tab open. The relay streams by itself from 08:40 to 16:35 WIB on trading days and closes its sockets outside those hours. In hours, trades reach the stage's Market Ocean tape within a second.
5. After each Chrome start, enter the 6-digit Ajaib PIN under **Now** on the options page. Chrome forgets it when it closes. The Ajaib tab checks it once: "Signed in." means Ajaib's frames carry your account id. A refused PIN is not tried again. Check the PIN and enter it again; Ajaib may lock the account after several wrong PINs. If the state says Ajaib asks for a second factor, sign in in the Ajaib tab itself. Without a PIN the relay still works, and its Ajaib frames carry the id once the Ajaib page has made a REST call of its own.
6. Once, with the Ajaib tab open, confirm in DevTools these guesses the relay makes, none of them seen in a capture yet:
   - the account id Ajaib's own subscribe frames send (Network, the `ws/trade` socket's first SUBSCRIBE) is the `sub` claim of the access token in the page's `Authorization` header (paste its middle part into a base64 decoder);
   - the page's REST calls go to `https://ht2.ajaib.co.id/api/`, the base the relay uses before the page made a call;
   - an `ORDER_BOOK_CUSTOM` socket takes more than 30 codes. An older capture tool capped it at 30 a socket; the relay subscribes every on-demand code on one socket.

The toolbar badge shows the worst target state: `KEY` for a rejected token, `RLD` when the dashboard no longer accepts the extension's protocol (rebuild and reload it), `…` while a target connects or retries.

## 13. Edge caching of recorded days

Recorded day loads are cached in the browser only (the `Cache-Control` values are in `apps/dashboard/src/server/market-live/routes.ts`). Before anyone adds edge caching through the Cache API, run this check on Staging, since `workers.dev` may not support the Cache API (spec apinrdw/kumora#138, "Recorded day loads"):

1. In a throwaway route deployed to Staging, `put` a response under a URL with `caches.default.put(url, response)`, then `match` the same URL in a later request.
2. Only if `match` returns the stored response does edge caching go in, keyed on the URL alone and checked after the gate. If it returns `undefined`, keep the browser cache as the only cache and record the result, with its date, in this step.
