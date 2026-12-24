# Deploying to Cloudflare

Two Workers share one D1 database (`grain_lineups`): private cron `grain-lineups-cron` (`wrangler.cron.jsonc`) and public app `grain-lineups` (`wrangler.jsonc`, live at https://grain-lineups.joanduarte.workers.dev). Run commands from the repo root using the pinned `wrangler` in `package.json`.

On a machine where `wrangler` is logged in, every deploy, secret, delete and `--remote` command below reaches production at once. So do `wrangler d1 time-travel restore` and any change to an R2 bucket or a KV namespace, with or without `--remote`. The Cloudflare and AWS MCP servers can write there too, with tools such as `execute` and `call_aws`.

## Private cron Worker

### 1. Log in, create D1 and R2

```sh
npx wrangler login && npx wrangler whoami
npx wrangler d1 create grain_lineups            # paste database_id into wrangler.cron.jsonc and wrangler.jsonc
npx wrangler r2 bucket create grain-lineups-raw
npx wrangler d1 migrations apply grain_lineups --remote -c wrangler.cron.jsonc
```

### 2. Deploy and check it is private

```sh
npm run check
npm run cron:deploy      # Deployed triggers must list only "schedule: 0 21 * * mon-fri", no URL
npx wrangler deployments list -c wrangler.cron.jsonc
curl -s -o /dev/null -w "%{http_code}\n" https://grain-lineups-cron.<your-subdomain>.workers.dev   # expect 404 or DNS error
```

In the Cloudflare dashboard (Workers → grain-lineups-cron → Settings → Domains & Routes), verify workers.dev is disabled, Preview URLs are disabled, and no routes exist.

### 3. Secret for the weekly note (Vercel AI Gateway)

Deploy the Worker first (step 2), then pipe the AI Gateway key straight into the secret so it is never printed or written to disk:

```sh
<command that outputs the new key> | npx wrangler secret put AI_GATEWAY_API_KEY -c wrangler.cron.jsonc
npx wrangler secret list -c wrangler.cron.jsonc
```

Override the default writer model (`src/note.ts`) with a `NOTE_MODEL` var if needed. Without `AI_GATEWAY_API_KEY`, the cron still ingests and logs `AI_GATEWAY_API_KEY is not set`.

### 4. First run

The cron runs weekdays at 21:00 UTC (18:00 ART), backfilling NABSA's five online editions and MAGyP's two files:

```sh
npx wrangler tail grain-lineups-cron
npx wrangler d1 execute grain_lineups --remote -c wrangler.cron.jsonc \
  --command "SELECT source, as_of, label, row_count, fetched_at FROM reports ORDER BY fetched_at DESC LIMIT 10"
```

### Catch up a missed run

NABSA keeps five editions online, so a missed day can be recovered for about a week. Because the Worker has no HTTP surface, deploy a one-off UTC schedule at least 20 minutes ahead (propagation can take up to 15 minutes), wait for the log line, then restore the regular schedule:

```sh
npx wrangler deploy -c wrangler.cron.jsonc --triggers "30 14 12 12 *" --var NOTE_CRON:"30 14 12 12 *"   # NOTE_CRON also writes the weekly note
npx wrangler tail grain-lineups-cron
npm run cron:deploy
```

Write a missed Friday note before Monday's edition is ingested, because the note covers the week of the latest stored edition.

### 5. Bring the history to the local app

```sh
npm run db:pull     # replaces local D1 with a full copy of remote D1
npm run dev
```

### Undo

Run `npm run db:pull` first and keep `.wrangler/remote.sql`. NABSA keeps only five editions online, so the older history cannot be fetched again. Deleting the bucket also removes the MAGyP originals, so download the ones you need first.

```sh
npx wrangler delete -c wrangler.cron.jsonc
npx wrangler d1 delete grain_lineups
npx wrangler r2 bucket delete grain-lineups-raw  # bucket must be empty first
```

## Public app (page + MCP)

```sh
npm run deploy        # builds web/, applies D1 migrations, creates OAUTH_KV on first deploy, deploys grain-lineups
```

Run `npm run deploy` before `npm run cron:deploy` when a release adds a D1 migration so the cron Worker sees the new columns.

- **Sign-in:** Set `OIDC_ISSUER`, `OIDC_CLIENT_ID`, and `OIDC_CLIENT_SECRET` ([auth.md](auth.md)). Until all three are set, `/authorize` returns 503 and `/mcp` accepts `MCP_TOKEN` in read-only compatibility mode; once set, `/mcp` requires OAuth and `MCP_TOKEN` can be removed (`npx wrangler secret delete MCP_TOKEN`).
- **Rate limit:** Configured in `wrangler.jsonc` (`ratelimits`); production behavior is documented in [engineering.md#limits](engineering.md#limits).
- **Smoke checks:** `/`, `/api/today`, and `/api/health` return 200 (`/api/health` returns 503 after three missed weekday runs); `POST /mcp` returns 401 with `resource_metadata`; `/.well-known/oauth-authorization-server` returns JSON; `POST /ingest` returns 404.
- **Connect:** claude.ai → Settings → Connectors → Add custom connector (`https://grain-lineups.joanduarte.workers.dev/mcp`), or `claude mcp add --transport http grain-lineups https://grain-lineups.joanduarte.workers.dev/mcp` and `/mcp` in Claude Code. Undo: `npx wrangler delete`.

## Deploy to Cloudflare button

The *Deploy to Cloudflare* button ([engineering.md#run-it](engineering.md#run-it)) copies the repo to the user's GitHub, provisions D1, R2, and KV, prompts for the bindings listed in `package.json`, and runs `npm run deploy`. Because it deploys only the app Worker, the copy starts empty until a `Lineups.Admin` user runs `run_ingest` or deploys `wrangler.cron.jsonc`.
