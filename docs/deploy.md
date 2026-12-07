# Deploying to Cloudflare

Two Workers share the code and one D1 database (`grain_lineups`):

| Worker | Config | What it is | URL |
|---|---|---|---|
| `grain-lineups-cron` | `wrangler.cron.jsonc`, `src/cron.ts` | Private. Cron only: ingests NABSA + MAGyP on weekdays, writes the weekly note on Fridays. No HTTP surface. | none |
| `grain-lineups` | `wrangler.jsonc`, `src/index.ts` | Public page, `/api/*`, and `/mcp` behind a Bearer token. Read-only: no cron, no `INGEST_TOKEN`. | https://grain-lineups.joanduarte.workers.dev |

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
npm run cron:deploy      # wrangler deploy -c wrangler.cron.jsonc; its "Deployed triggers" list must show only "schedule: 0 21 * * 1-5", no URL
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

The cron runs at 21:00 UTC (18:00 ART), Monday to Friday. Watch it, or check D1 afterwards:

```sh
npx wrangler tail grain-lineups-cron
npx wrangler d1 execute grain_lineups --remote -c wrangler.cron.jsonc \
  --command "SELECT source, as_of, label, row_count, fetched_at FROM reports ORDER BY fetched_at DESC LIMIT 10"
```

The first run stores the five NABSA editions online (a backfill) and MAGyP's two files.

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
npm run deploy                                   # builds web/ and deploys grain-lineups (same D1 as the cron)
TOK=$(openssl rand -hex 32)
security add-generic-password -U -s grain-lineups-mcp -a joan -w "$TOK"   # macOS keychain
printf '%s' "$TOK" | npx wrangler secret put MCP_TOKEN; unset TOK
```

Rate limit: Cloudflare's native Rate Limiting binding (`ratelimits` in `wrangler.jsonc`) limits each IP to 60 requests a minute on `/api/*` and 30 on `/mcp` (429 past it). In local `wrangler dev` it cuts off exactly; in production the count is approximate (per location), and a burst of ~250 requests was not seen to be cut off. A firm limit needs a custom domain with a WAF rate-limiting rule.

Checks: `/` and `/api/today` answer 200; `POST /mcp` answers 401 without the token and 200 with it; `POST /ingest` answers 404.

Connect Claude Code (the token comes from the keychain, never typed or printed):

```sh
claude mcp add --transport http grain-lineups https://grain-lineups.joanduarte.workers.dev/mcp \
  --header "Authorization: Bearer $(security find-generic-password -s grain-lineups-mcp -a joan -w)"
```

A claude.ai custom connector needs OAuth in front of `/mcp`; the Bearer token works in Claude Code, the MCP Inspector and scripts. Rotate with the same three lines as above. Undo: `npx wrangler delete`.
