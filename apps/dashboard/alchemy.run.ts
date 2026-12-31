import * as Cloudflare from "@alchemy.run/cloudflare"
import {
  devPort,
  TEST,
  isReleaseStage,
  paysForOutsideCalls,
  stackName,
  stageKind,
  stageUrl,
  type Stage,
} from "@workspace/deploy"
import { stackOptions, stackStage, websiteProps } from "@workspace/deploy/stack"
import * as Alchemy from "alchemy"
import * as RemovalPolicy from "alchemy/RemovalPolicy"
import { Stack } from "alchemy/Stack"
import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import * as Redacted from "effect/Redacted"

import { SENDER, SENDING_SUBDOMAIN } from "./src/server/auth/sender.ts"
import type { RunParams } from "./src/server/archive/run.ts"
import { runsSourceCrons, stageCrons } from "./src/server/stage-crons.ts"

// Every D1 is created in apac. The hint is fixed at creation, so a stage
// whose database predates it had it replaced, copied by a clone that was
// removed once each production cutover was confirmed. A later replace
// copies nothing.
const apacDatabase = (id: string, migrations: string) =>
  Cloudflare.D1.Database(id, { migrations, primaryLocationHint: "apac" })

// Which apac AuthDb this is. apac names a region, not a city: rolls 1 and 2
// landed in Tokyo and Osaka, roll 3 in Hong Kong, ~55 ms from the Singapore
// requests. The name keeps the database in place; changing it would replace
// AuthDb and lose its data, since nothing clones it any more.
const AUTH_DB_ROLL = 3

// scripts/auth-schema.ts replays the same directory for the drift check and
// the handler test seam. apps/e2e/reset-test-stage.ts reads this resource's
// state file, AuthDb.json, by this id.
// Decision: every D1 is created in apac, and replacing one copies nothing
// (apps/dashboard/docs/adr/0124-every-d1-is-created-in-apac-and-replacing-one-copies-nothing.md)
const AuthDb = Effect.gen(function* () {
  const { name, stage } = yield* Stack
  return yield* Cloudflare.D1.Database("AuthDb", {
    // D1 names are at most 64 characters.
    name: `${name}-AuthDb-${AUTH_DB_ROLL}-${stage}`.slice(0, 64),
    migrations: "./migrations",
    primaryLocationHint: "apac",
  })
})

// Parsed holdings: the parse runs parse reports into it, the stock page
// reads it. Bound on every stage like the archive buckets; only
// Production's fills, since only Production's buckets hold reports.
// Decision: a data set gets a D1 of its own, read replication off
// (apps/dashboard/docs/adr/0001-each-data-set-gets-its-own-d1-with-read-replication-off.md)
//
// Decision: every D1 is created in apac, and replacing one copies nothing
// (apps/dashboard/docs/adr/0124-every-d1-is-created-in-apac-and-replacing-one-copies-nothing.md)
const HoldingsDb = apacDatabase("HoldingsDb", "./holdings-migrations")

// Each buildable day's broker totals and candles: every stage's trading-day
// objects write their own stage's, and its stock page reads them by range.
// apps/e2e/reset-test-stage.ts reads its state file, BrokerTotalsDb.json, by
// this id, and apps/e2e/support/broker-totals.ts seeds its tables by it, in
// the migration's column order.
// Decision: a data set gets a D1 of its own, read replication off
// (apps/dashboard/docs/adr/0001-each-data-set-gets-its-own-d1-with-read-replication-off.md)
//
// Decision: every D1 is created in apac, and replacing one copies nothing
// (apps/dashboard/docs/adr/0124-every-d1-is-created-in-apac-and-replacing-one-copies-nothing.md)
const BrokerTotalsDb = apacDatabase(
  "BrokerTotalsDb",
  "./broker-totals-migrations"
)

// Each sealed day's Day close: every stage's trading-day objects write their
// own stage's at the seal, and Market Summary reads it. Nothing rebuilds it,
// so Production's survives a stack destroy. apps/e2e/reset-test-stage.ts
// reads its state file, DayCloseDb.json, by this id, and
// apps/e2e/support/day-close.ts seeds its tables by it.
// Decision: a data set gets a D1 of its own, read replication off
// (apps/dashboard/docs/adr/0001-each-data-set-gets-its-own-d1-with-read-replication-off.md)
//
// Decision: a Day close is kept at the seal, in a D1 of its own
// (apps/dashboard/docs/adr/0184-a-day-close-is-kept-at-the-seal-in-a-d1-of-its-own.md)
//
// Decision: every D1 is created in apac, and replacing one copies nothing
// (apps/dashboard/docs/adr/0124-every-d1-is-created-in-apac-and-replacing-one-copies-nothing.md)
const DayCloseDb = apacDatabase("DayCloseDb", "./day-close-migrations")

// Both archives' metadata: the report index, read by the admin pages. On
// every stage like the archive buckets; it fills from its stage's buckets
// (src/server/archive/report-index.ts).
// Decision: a data set gets a D1 of its own, read replication off
// (apps/dashboard/docs/adr/0001-each-data-set-gets-its-own-d1-with-read-replication-off.md)
//
// Decision: every D1 is created in apac, and replacing one copies nothing
// (apps/dashboard/docs/adr/0124-every-d1-is-created-in-apac-and-replacing-one-copies-nothing.md)
const ArchiveDb = apacDatabase("ArchiveDb", "./archive-migrations")

// Decision: Production alone owns the mailer.pusat.ai sending subdomain
// (apps/dashboard/docs/adr/0002-production-alone-owns-the-mail-sending-subdomain.md)
const SendingSubdomain = Effect.gen(function* () {
  const { accountId } = yield* yield* Cloudflare.CloudflareEnvironment
  const zone = yield* Cloudflare.Zone.findZoneByName({
    accountId,
    name: "pusat.ai",
  }).pipe(Effect.orDie)
  if (zone === undefined)
    return yield* Effect.die(new Error("Zone pusat.ai is not in the account"))
  return yield* Cloudflare.Email.SendingSubdomain("MailSender", {
    zoneId: zone.id,
    name: SENDING_SUBDOMAIN,
    previewEnabled: false,
  })
})

// Cloudflare's always-pass Turnstile keys, for every stage without its own
// widget: Previews, Dev and Test never show a real challenge.
// apps/e2e/support/turnstile.ts hands the dummy token this secret accepts.
const TURNSTILE_TEST_KEYS = {
  siteKey: "1x00000000000000000000AA",
  secretKey: Redacted.make("1x0000000000000000000000000000000AA"),
}

// Production and Staging each own a widget for their own hostname.
const turnstileKeys = (stage: Stage) =>
  Effect.gen(function* () {
    if (!(yield* isReleaseStage(stage))) return TURNSTILE_TEST_KEYS
    const widget = yield* Cloudflare.Turnstile.Widget("Turnstile", {
      domains: [new URL(yield* stageUrl("dashboard", stage)).hostname],
      mode: "managed",
    })
    return { siteKey: widget.sitekey, secretKey: widget.secret }
  })

// Workers AI, on Production only: the ownership-change parse run of every
// other stage reads the forms by rules and asks Workers AI nothing
// (src/server/ownership-changes/workers-ai.ts).
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
//
// Decision: only Production calls a service billed by use
// (packages/deploy/docs/adr/0005-only-production-calls-a-service-billed-by-use.md)
const workersAi = (stage: Stage) =>
  Effect.gen(function* () {
    const ai: Partial<Record<"AI", Cloudflare.AIBinding>> =
      (yield* paysForOutsideCalls(stage)) ? { AI: Cloudflare.Workers.AI() } : {}
    return ai
  })

// The Stage this stack runs on. Read inside a stack's Effect, where an unknown
// Stage is a defect alchemy prints.
const currentStage = Effect.gen(function* () {
  return yield* Effect.orDie(stackStage((yield* Stack).stage))
})

export const Website = Cloudflare.Website.Vite(
  "Dashboard",
  Effect.gen(function* () {
    const stage = yield* currentStage
    const turnstile = yield* turnstileKeys(stage)
    // Decision: Google sign-in binds by stage, on Production and Staging only
    // (apps/dashboard/docs/adr/0003-google-sign-in-is-bound-by-stage.md)
    const google: Partial<
      Record<
        "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET",
        Config.Config<Redacted.Redacted<string>>
      >
    > = (yield* isReleaseStage(stage))
      ? {
          GOOGLE_CLIENT_ID: Config.Redacted("GOOGLE_CLIENT_ID"),
          GOOGLE_CLIENT_SECRET: Config.Redacted("GOOGLE_CLIENT_SECRET"),
        }
      : {}
    const ai = yield* workersAi(stage)
    // Decision: the Test stage alone takes a Market Live Waves clock offset
    // (apps/dashboard/docs/adr/0004-the-test-stage-alone-takes-a-market-live-clock-offset.md)
    const clockOffset: Partial<
      Record<
        "MARKET_LIVE_CLOCK_OFFSET",
        Config.Config<Redacted.Redacted<string>>
      >
    > =
      stage === TEST
        ? {
            // Unset: no shift.
            MARKET_LIVE_CLOCK_OFFSET: Config.Redacted(
              "MARKET_LIVE_CLOCK_OFFSET"
            ).pipe(Config.withDefault(Redacted.make("0"))),
          }
        : {}
    // Decision: the Test stage alone moves days to R2 in Streaming hours
    // (apps/dashboard/docs/adr/0005-the-test-stage-alone-moves-days-to-r2-in-streaming-hours.md)
    const testMoves: Partial<Record<"MARKET_LIVE_MOVES_ANY_HOUR", "on">> =
      stage === TEST ? { MARKET_LIVE_MOVES_ANY_HOUR: "on" } : {}
    // The stage's crons and their Decisions: src/server/stage-crons.ts.
    const kind = yield* stageKind(stage)
    const crons = stageCrons(yield* runsSourceCrons(kind))
    return {
      ...(yield* websiteProps("dashboard", stage)),
      crons,
      rootDir: import.meta.dirname,
      // Market Live Waves' sockets ahead of TanStack Start, and the Durable Object
      // classes (spec apinrdw/kumora#138, "The custom Worker entry and the gate").
      main: "src/worker.ts",
      dev: { port: yield* devPort("dashboard"), strictPort: true },
      env: {
        AUTH_DB: AuthDb,
        HOLDINGS_DB: HoldingsDb,
        BROKER_TOTALS_DB: BrokerTotalsDb,
        // Decision: a Day close is kept at the seal, in a D1 of its own
        // (apps/dashboard/docs/adr/0184-a-day-close-is-kept-at-the-seal-in-a-d1-of-its-own.md)
        DAY_CLOSE_DB: DayCloseDb.pipe(
          RemovalPolicy.retain((yield* stageKind(stage)) === "production")
        ),
        // Decision: only Production's ArchiveDb survives a stack destroy
        // (apps/dashboard/docs/adr/0126-only-production-s-archivedb-survives-a-stack-destroy.md)
        ARCHIVE_DB: ArchiveDb.pipe(
          RemovalPolicy.retain((yield* stageKind(stage)) === "production")
        ),
        AUTH_BASE_URL: yield* stageUrl("dashboard", stage),
        // Decision: the Worker learns its stage kind from its stack
        // (apps/dashboard/docs/adr/0150-the-worker-learns-its-stage-kind-from-its-stack.md)
        STAGE_KIND: kind,
        BETTER_AUTH_SECRET: Alchemy.makeRandom("BetterAuthSecret"),
        EMAIL: Cloudflare.Email.SendEmail("Email", {
          allowedSenderAddresses: [SENDER],
        }),
        // Public: the sign-up and reset pages render the widget with it.
        TURNSTILE_SITE_KEY: turnstile.siteKey,
        TURNSTILE_SECRET_KEY: turnstile.secretKey,
        // Infisical /dashboard on deployed and Dev stages; the process
        // environment on the Test stage (apps/e2e/playwright.config.ts sets
        // it, turbo.json passes it through). Redacted, so it binds as
        // secret_text like the other Infisical values (packages/deploy/src/stack.ts).
        ADMIN_EMAILS: Config.Redacted("ADMIN_EMAILS"),
        // The relay's shared secret: Infisical /dashboard of `prod` and
        // `staging` (Previews and Dev stages share staging's); the process
        // environment on the Test stage, like ADMIN_EMAILS.
        INGEST_TOKEN: Config.Redacted("INGEST_TOKEN"),
        // One trading-day object per WIB date; src/worker.ts exports the
        // class. Untyped: the object has no RPC, only fetch, and its module
        // needs Workers types the tests' typecheck runs without.
        // apps/e2e/reset-test-stage.ts empties both classes' local storage
        // by these names before each e2e run.
        TRADING_DAY: Cloudflare.DurableObject("TradingDay"),
        // The one index of sealed days, the day strip's source
        // (src/server/market-live/day-index-object.ts). Untyped, like
        // TRADING_DAY.
        MARKET_LIVE_INDEX: Cloudflare.DurableObject("DayIndex"),
        // Cold days: each recorded day's finished answers once it moves out
        // of its trading-day object (src/server/market-live/cold-bucket.ts).
        // Decision: one bucket per stage; only Production's survives a stack destroy
        // (apps/dashboard/docs/adr/0006-only-production-s-buckets-survive-a-stack-destroy.md)
        DAYS_BUCKET: Cloudflare.R2.Bucket("DaysBucket", {
          forceDestroy: (yield* stageKind(stage)) !== "production",
        }),
        // The shareholding archive and its archive run, on every stage, so
        // the code runs the same everywhere; outside Production the bucket
        // stays empty. src/worker.ts exports the Workflow class.
        SHAREHOLDING_ARCHIVE_BUCKET: Cloudflare.R2.Bucket(
          "ShareholdingArchiveBucket",
          // Decision: one bucket per stage; only Production's survives a stack destroy
          // (apps/dashboard/docs/adr/0006-only-production-s-buckets-survive-a-stack-destroy.md)
          { forceDestroy: (yield* stageKind(stage)) !== "production" }
        ),
        // Typed as every archive Workflow is, so the shared start
        // (src/server/archive/runs.ts) can create its runs.
        SHAREHOLDING_ARCHIVE: Cloudflare.Workflow<RunParams>(
          "ShareholdingArchive",
          { className: "ShareholdingArchive" }
        ),
        // The KSEI archive and its KSEI archive run, on every stage like the
        // shareholding archive's, in a bucket of their own.
        KSEI_ARCHIVE_BUCKET: Cloudflare.R2.Bucket(
          "KseiArchiveBucket",
          // Decision: one bucket per stage; only Production's survives a stack destroy
          // (apps/dashboard/docs/adr/0006-only-production-s-buckets-survive-a-stack-destroy.md)
          { forceDestroy: (yield* stageKind(stage)) !== "production" }
        ),
        KSEI_ARCHIVE: Cloudflare.Workflow<RunParams>("KseiArchive", {
          className: "KseiArchive",
        }),
        // The disclosure archive and its disclosure run, on every stage like
        // the other archives, in a bucket of their own.
        DISCLOSURE_ARCHIVE_BUCKET: Cloudflare.R2.Bucket(
          "DisclosureArchiveBucket",
          // Decision: one bucket per stage; only Production's survives a stack destroy
          // (apps/dashboard/docs/adr/0006-only-production-s-buckets-survive-a-stack-destroy.md)
          { forceDestroy: (yield* stageKind(stage)) !== "production" }
        ),
        DISCLOSURE_ARCHIVE: Cloudflare.Workflow<RunParams>(
          "DisclosureArchive",
          { className: "DisclosureArchive" }
        ),
        // The KSEI parse run, which parses the KSEI archive's Kepemilikan
        // Efek files into HoldingsDb, on every stage like the archive runs.
        KSEI_PARSE: Cloudflare.Workflow<RunParams>("KseiParse", {
          className: "KseiParse",
        }),
        // The classification parse run, which parses the shareholding
        // archive's classification reports into HoldingsDb, on every stage
        // like the archive runs.
        CLASSIFICATION_PARSE: Cloudflare.Workflow<RunParams>(
          "ClassificationParse",
          { className: "ClassificationParse" }
        ),
        // The investor-type parse run, which parses the shareholding
        // archive's investor-type reports into HoldingsDb, on every stage
        // like the classification parse run.
        INVESTOR_TYPE_PARSE: Cloudflare.Workflow<RunParams>(
          "InvestorTypeParse",
          { className: "InvestorTypeParse" }
        ),
        // The above-1% parse run, which parses the shareholding archive's
        // holders-above-1% reports into HoldingsDb, on every stage like the
        // other parse runs.
        ABOVE_1_PARSE: Cloudflare.Workflow<RunParams>("Above1Parse", {
          className: "Above1Parse",
        }),
        // The above-5% parse run, which parses the shareholding archive's
        // daily holders-above-5% reports, and the PDFs the disclosure
        // archive holds of earlier ones, into HoldingsDb, on every stage
        // like the other parse runs.
        ABOVE_5_PARSE: Cloudflare.Workflow<RunParams>("Above5Parse", {
          className: "Above5Parse",
        }),
        // The register-report parse run, which parses the disclosure archive's
        // register reports into HoldingsDb, on every stage like the other
        // parse runs.
        REGISTER_REPORT_PARSE: Cloudflare.Workflow<RunParams>(
          "RegisterReportParse",
          { className: "RegisterReportParse" }
        ),
        // The ownership-change parse run, which reads the disclosure
        // archive's ownership changes into HoldingsDb, by rules and Workers
        // AI, on every stage like the other parse runs; only Production's
        // asks Workers AI.
        OWNERSHIP_CHANGE_PARSE: Cloudflare.Workflow<RunParams>(
          "OwnershipChangeParse",
          { className: "OwnershipChangeParse" }
        ),
        // The inferred broker run, which matches ownership changes against
        // the recorded days' running trades into HoldingsDb, on every stage:
        // it reads only the stage's own stores.
        INFERRED_BROKER_MATCH: Cloudflare.Workflow<RunParams>(
          "InferredBrokerMatch",
          { className: "InferredBrokerMatch" }
        ),
        // The attachment migration run, which moves the disclosure archive's
        // attachments stored before pointers onto their blobs. Only an admin
        // starts one, on every stage.
        ATTACHMENT_MIGRATION: Cloudflare.Workflow<RunParams>(
          "AttachmentMigration",
          { className: "AttachmentMigration" }
        ),
        // The weekly profile snapshot run, which keeps each company's board,
        // shareholder and subsidiary lists in ArchiveDb, on every stage like
        // the archive runs.
        PROFILE_SNAPSHOT: Cloudflare.Workflow<RunParams>("ProfileSnapshot", {
          className: "ProfileSnapshot",
        }),
        // Company logos, which /logos/{CODE} serves (src/server/logos/).
        // On every stage like the archive buckets; only Production's fills.
        LOGO_BUCKET: Cloudflare.R2.Bucket("LogoBucket", {
          forceDestroy: (yield* stageKind(stage)) !== "production",
        }),
        ...google,
        ...ai,
        ...clockOffset,
        ...testMoves,
      },
    }
  })
)

export type DashboardEnv = Cloudflare.InferEnv<typeof Website>

declare module "@workspace/server" {
  interface Register {
    readonly env: DashboardEnv
  }
}

// A resource that needs a Cloudflare permission the deploy tokens lack adds it
// to docs/runbooks/deploy.md, "Cloudflare API tokens", in the same PR: the
// yearly rotation makes the new tokens from that list alone.
export default Alchemy.Stack(
  // Alchemy.Stack takes its name and options as values; both are pure.
  Effect.runSync(stackName("dashboard")),
  Effect.runSync(stackOptions("dashboard")),
  Effect.gen(function* () {
    const stage = yield* currentStage
    if ((yield* stageKind(stage)) === "production") yield* SendingSubdomain
    const website = yield* Website
    return { url: website.url.as<string>() }
  })
)
