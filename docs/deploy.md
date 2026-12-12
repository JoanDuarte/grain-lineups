# Deploying to Cloudflare

Two Workers share the code and one D1 database (`grain_lineups`):

| Worker | Config | What it is | URL |
|---|---|---|---|
| `grain-lineups-cron` | `wrangler.cron.jsonc`, `src/cron.ts` | Private. Cron only: ingests NABSA + MAGyP on weekdays, writes the weekly note on Fridays. No HTTP surface. | none |
| `grain-lineups` | `wrangler.jsonc`, `src/index.ts` | Public page, `/api/*`, and `/mcp` behind OAuth (company sign-in, [auth.md](auth.md)). No cron; writes only when a `Lineups.Admin` user runs `run_ingest` or `generate_weekly_note`. | https://grain-lineups.joanduarte.workers.dev |

Both bundles import only the NABSA and MAGyP adapters. Commands use the wrangler version pinned in `package.json`, run from the repo root.

## Private cron Worker

"Private" means: `workers_dev: false`, `preview_urls: false`, no `routes` or custom domains, and `fetch` answers 404 to anything. The bundle only contains the NABSA and MAGyP adapters (`src/cron.ts` imports them directly), so Williams/ANTARES code is not even uploaded. BCR is never ingested.

### 1. Log in, create D1 and R2

```sh
npx wrangler login && npx wrangler whoami
npx wrangler d1 create grain_lineups            # paste the printed database_id into wrangler.cron.jsonc (and wrangler.jsonc)
npx wrangler r2 bucket create grain-lineups-raw
npx wrangler d1 migrations apply grain_lineups --remote -c wrangler.cron.jsonc
```

### 2. Deploy and check it is private

```sh
npm test && npm run typecheck
npm run cron:deploy      # wrangler deploy -c wrangler.cron.jsonc; its "Deployed triggers" list must show only "schedule: 0 21 * * mon-fri", no URL
npx wrangler deployments list -c wrangler.cron.jsonc
curl -s -o /dev/null -w "%{http_code}\n" https://grain-lineups-cron.<your-subdomain>.workers.dev   # expect no answer from the Worker (404 / DNS error)
```

In the dashboard (Workers → grain-lineups-cron → Settings → Domains & Routes): workers.dev **disabled**, Preview URLs **disabled**, no routes.

### 3. Secret for the weekly note (Vercel AI Gateway)

The Worker must exist before its secret is set (step 2). Create an AI Gateway key in Vercel and pipe it straight into the secret, so it is never printed or written to a file:

```sh
<command that outputs the new key> | npx wrangler secret put AI_GATEWAY_API_KEY -c wrangler.cron.jsonc
npx wrangler secret list -c wrangler.cron.jsonc  # shows the name only
```

Model: `anthropic/claude-sonnet-5.5` by default; override with a `NOTE_MODEL` var. Without the key the cron still ingests and the note step logs `AI_GATEWAY_API_KEY is not set`.

### 4. First run

The cron runs at 21:00 UTC (18:00 ART), Monday to Friday. The schedule names its days (`mon-fri`) because Cloudflare numbers them from 1 = Sunday: `1-5` runs Sunday to Thursday and never on Friday. Watch it, or check D1 afterwards:

```sh
npx wrangler tail grain-lineups-cron
npx wrangler d1 execute grain_lineups --remote -c wrangler.cron.jsonc \
  --command "SELECT source, as_of, label, row_count, fetched_at FROM reports ORDER BY fetched_at DESC LIMIT 10"
```

The first run stores the five NABSA editions online (a backfill) and MAGyP's two files.

### Catch up a missed run

NABSA keeps five editions online, so a missed day can be recovered for about a week. The Worker has no HTTP surface, so run it once on a one-off schedule (UTC, at least 20 minutes ahead: a schedule change can take up to 15 minutes to reach Cloudflare's network), then put the regular schedule back:

```sh
npx wrangler deploy -c wrangler.cron.jsonc --triggers "30 14 12 12 *" --var NOTE_CRON:"30 14 12 12 *"   # 12 Dec, 14:30 UTC; NOTE_CRON makes that run write the weekly note too
npx wrangler tail grain-lineups-cron     # wait for the "cron" line (and "note")
npm run cron:deploy                      # regular schedule again, NOTE_CRON gone
```

The weekly note covers the week of the latest stored edition, so write a missed Friday note before Monday's edition is ingested.

### 5. Bring the history to the local app

```sh
npm run db:pull     # replaces the local database with a full copy (schema + data) of the deployed one
npm run dev
```

### Undo

```sh
npx wrangler delete -c wrangler.cron.jsonc      # removes the Worker and its cron
npx wrangler d1 delete grain_lineups
npx wrangler r2 bucket delete grain-lineups-raw  # the bucket must be empty first
```

## Public app (page + MCP)

```sh
npm run deploy        # builds web/, applies D1 migrations (no-op when current), creates OAUTH_KV on first deploy, deploys grain-lineups. Run it before cron:deploy when a release adds a migration: the cron Worker writes to the new columns
```

Sign-in: set `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` as secrets ([auth.md](auth.md), Microsoft Entra ID step by step). Until then `/authorize` answers 503 and `/mcp` stays closed. The old `MCP_TOKEN` secret is ignored on a deployed Worker; delete it with `npx wrangler secret delete MCP_TOKEN`.

Rate limit: Cloudflare's native Rate Limiting binding (`ratelimits` in `wrangler.jsonc`) limits each IP to 60 requests a minute on `/api/*` and 30 on `/mcp` and the OAuth endpoints (429 past it). In local `wrangler dev` it cuts off exactly; in production the count is approximate (per location), and a burst of ~70 requests (65 in parallel) got no 429. A firm limit needs a custom domain with a WAF rate-limiting rule.

Checks: `/`, `/api/today` and `/api/health` answer 200 (`/api/health` answers 503 when no NABSA edition has arrived for three weekday runs); `POST /mcp` answers 401 with a `resource_metadata` challenge; `/.well-known/oauth-authorization-server` answers JSON; `POST /ingest` answers 404.

Connect: claude.ai → Settings → Connectors → Add custom connector, URL `https://grain-lineups.joanduarte.workers.dev/mcp`; or `claude mcp add --transport http grain-lineups https://grain-lineups.joanduarte.workers.dev/mcp` and `/mcp` in Claude Code to sign in. Undo: `npx wrangler delete`.

## Deploy to Cloudflare button

The *Deploy to Cloudflare* button ([engineering.md](engineering.md#run-it)) copies the repo to the user's GitHub and deploys the public app (`wrangler.jsonc`) with Workers Builds. It creates the D1 database, R2 bucket and KV namespace in their account, asks for the secrets listed in `.dev.vars.example` (described in `package.json` → `cloudflare.bindings`), and runs `npm run deploy`, which applies the D1 migrations. The copy starts empty: the cron Worker is not part of it, so a `Lineups.Admin` user fills it with the `run_ingest` MCP tool, or deploys `wrangler.cron.jsonc` separately.

## CI

`.github/workflows/ci.yml` runs `npm run lint` (oxlint, correctness rules), `npm run typecheck` and `npm test` on every push and pull request, from a clean clone (the raw-file tests skip). It does not deploy: deploys stay manual (`npm run deploy`, `npm run cron:deploy`).
