# Deploying to Cloudflare

This guide has not been run. Nothing is deployed yet. The commands use the wrangler version pinned in `package.json`, run from the repo root.

## 0. Before you start

- A Cloudflare account. Workers Free covers this; D1 and R2 have free tiers. Cron Triggers are included.
- `ENABLED_SOURCES` in `wrangler.jsonc` must stay `nabsa,magyp`. Williams/ANTARES is local-only and must never run on a deployed instance (docs/sources.md).
- The page at `/` is public. It shows normalised NABSA/MAGyP facts with attribution. If you want it private, put the route behind Cloudflare Access (Zero Trust → Access → Applications) before you share the URL. `/mcp` always requires the token.

## 1. Log in

```sh
npx wrangler login
npx wrangler whoami
```

## 2. Create D1 and R2

```sh
npx wrangler d1 create grain_lineups
# → prints  "database_id": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
```

Paste that id into `wrangler.jsonc`, replacing `REPLACE_WITH_D1_DATABASE_ID`:

```jsonc
{ "binding": "DB", "database_name": "grain_lineups", "database_id": "<the id>", "migrations_dir": "migrations" }
```

```sh
npx wrangler r2 bucket create grain-lineups-raw
npx wrangler d1 migrations apply grain_lineups --remote
```

## 3. Secrets

```sh
openssl rand -hex 32 | tee /dev/tty | npx wrangler secret put MCP_TOKEN      # required: Bearer token for /mcp
openssl rand -hex 32 | tee /dev/tty | npx wrangler secret put INGEST_TOKEN   # optional: enables POST /ingest for backfill
npx wrangler secret list
```

Keep both values in a password manager; Cloudflare will not show them again. Without `MCP_TOKEN` the `/mcp` endpoint answers 401 to everyone. Without `INGEST_TOKEN`, `/ingest` does not exist and only the cron ingests.

## 4. Deploy

```sh
npm test && npm run typecheck
npx wrangler deploy
# → https://grain-lineups.<your-subdomain>.workers.dev
```

## 5. First data and checks

```sh
URL=https://grain-lineups.<your-subdomain>.workers.dev
curl -X POST -H "authorization: Bearer $INGEST_TOKEN" "$URL/ingest"   # backfills NABSA's 5 editions online + MAGyP
curl "$URL/reports"
open "$URL/"
curl -s -o /dev/null -w "%{http_code}\n" -X POST "$URL/mcp"            # expect 401
npx wrangler tail                                                       # watch the 21:00 UTC weekday cron
```

## 6. Connect Claude to the MCP

- Claude Code:
  ```sh
  claude mcp add --transport http grain-lineups "$URL/mcp" --header "Authorization: Bearer $MCP_TOKEN"
  ```
- Other clients (MCP Inspector, Claude Desktop through a remote-MCP config): streamable HTTP at `$URL/mcp`, header `Authorization: Bearer <MCP_TOKEN>`.
- claude.ai custom connectors authenticate with OAuth, not a static header. To use one, add OAuth in front of `/mcp` (Cloudflare `workers-oauth-provider`, or Cloudflare Access as an OAuth IdP) and keep the Bearer check for scripts.

## Rotating the token

```sh
openssl rand -hex 32 | npx wrangler secret put MCP_TOKEN   # takes effect immediately; update clients
```

## Undo

```sh
npx wrangler delete                       # removes the Worker (and its cron)
npx wrangler d1 delete grain_lineups
npx wrangler r2 bucket delete grain-lineups-raw   # the bucket must be empty first
```
