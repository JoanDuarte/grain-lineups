# JSON API, staleness health check, and MCP server

The Worker exposes read-only JSON endpoints backing the web UI, enforces input validation and staleness signaling on `/api/health`, protects `/mcp` with OAuth 2.1 discovery and Bearer auth, and serves a local-only dev consent page at `/authorize` when `DEV_LOGIN=true`.

## Sub-features

- `api-read-endpoints` returns valid JSON and `x-request-id` headers from `/api/today`, `/api/river`, `/api/week`, `/api/note`, and `/api/reports`.
- `api-input-guards` rejects invalid `group_by` keys and malformed `at` timestamps with HTTP `400`, and rejects non-GET methods on `/api/*` with HTTP `405`.
- `api-health-fresh-stale` returns HTTP `200` (`ok: true`) when fewer than 3 weekdays have elapsed since the latest NABSA edition and HTTP `503` (`ok: false`) at 3 or more missed weekdays.
- `mcp-auth-boundary` denies anonymous `POST /mcp` with HTTP `401` and serves OAuth metadata at `/.well-known/oauth-protected-resource/mcp`.
- `mcp-tools-query` lists all registered tools and executes a real query tool (`vessel_history` or `search_lineup`) with the local `MCP_TOKEN`.
- `mcp-oauth-consent-ui` renders the local dev consent page (`Allow as read`, `Allow as admin`, `Deny`) in the browser for a registered OAuth client.

## How to get to it (user POV)

- Call `/api/today`, `/api/river`, `/api/week`, `/api/note`, `/api/reports`, and `/api/health` with HTTP `GET`.
- Connect an MCP client to `/mcp` (which hits `401`, reads `/.well-known/oauth-protected-resource/mcp`, registers at `/register`, and opens `/authorize` in a browser) or send a Bearer token on localhost dev.

## Driving it with curl and orca browser

Preconditions:

- `verify-env.mjs doctor --run-dir "$RUN_DIR"` returned `ok: true`.
- `BASE_URL` and `MCP_TOKEN` (`verify-mcp-token`) come from `$RUN_DIR/instance.json`.

- **Check core JSON endpoints.** Run:
  ```sh
  curl -sfD "$EVIDENCE_DIR/api-health-and-mcp/today.headers" "$BASE_URL/api/today" -o "$EVIDENCE_DIR/api-health-and-mcp/today.json"
  curl -sf "$BASE_URL/api/reports" -o "$EVIDENCE_DIR/api-health-and-mcp/reports.json"
  ```
  Confirm `today.headers` includes `x-request-id:` and `x-content-type-options: nosniff`, `today.json` has `report.label === "Circ. 230"`, and `reports.json` has 10 entries (8 `nabsa`, 1 `magyp`, 1 `magyp_weekly`, and zero `antares`).
- **Check API input guards and method enforcement.** Run:
  ```sh
  curl -s -o /dev/null -w "bad_group=%{http_code}\n" "$BASE_URL/api/week?group_by=__proto__"
  curl -s -o /dev/null -w "bad_at=%{http_code}\n" "$BASE_URL/api/health?at=not-a-date"
  curl -s -X POST -o /dev/null -w "post_api=%{http_code}\n" "$BASE_URL/api/today"
  ```
  Confirm `bad_group=400`, `bad_at=400`, and `post_api=405`.
- **Check `/api/health` fresh and stale thresholds.** Run:
  ```sh
  curl -s -w "\nHTTP %{http_code}\n" "$BASE_URL/api/health?at=2026-12-14T12:00:00Z"
  curl -s -w "\nHTTP %{http_code}\n" "$BASE_URL/api/health?at=2026-12-20T00:00:00Z"
  ```
  Confirm the first returns `HTTP 200` with `"ok":true` and `"missed_weekdays":0`, and the second returns `HTTP 503` with `"ok":false` and `"missed_weekdays":5`.
- **Check MCP auth boundary and discovery.** Run:
  ```sh
  curl -s -X POST -o /dev/null -w "anon_mcp=%{http_code}\n" -H "content-type: application/json" -d '{}' "$BASE_URL/mcp"
  curl -sf "$BASE_URL/.well-known/oauth-protected-resource/mcp"
  ```
  Confirm `anon_mcp=401` and the metadata JSON names `"resource":"$BASE_URL/mcp"`.
- **Call MCP `tools/list` and `vessel_history`.** Run:
  ```sh
  curl -sf -X POST "$BASE_URL/mcp" \
    -H "authorization: Bearer verify-mcp-token" \
    -H "content-type: application/json" \
    -H "accept: application/json, text/event-stream" \
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"vessel_history","arguments":{"vessel":"LADY SACHA"}}}'
  ```
  Confirm HTTP `200` and the returned JSON text includes `LADY SACHA` rows at `ROSARIO` / `CARGILL VGG` across multiple circulars.
- **Verify OAuth dev consent page in Orca browser.** Register a local test client and open `/authorize` in `$PAGE_ID`:
  ```sh
  CLIENT_ID="$(curl -sf -X POST "$BASE_URL/register" -H "content-type: application/json" \
    -d '{"client_name":"Verify Pilot","redirect_uris":["http://127.0.0.1:9999/cb"]}' | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log(d.client_id)")"
  AUTH_URL="$BASE_URL/authorize?response_type=code&client_id=$CLIENT_ID&redirect_uri=http%3A%2F%2F127.0.0.1%3A9999%2Fcb&scope=lineups%3Aread&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256"
  ORCA goto --page "$PAGE_ID" --url "$AUTH_URL" --json
  ORCA wait --page "$PAGE_ID" --text "Allow Verify Pilot to query grain-lineups?" --json
  ORCA snapshot --page "$PAGE_ID" --interactive
  ```
  Confirm the consent page shows heading `Allow Verify Pilot to query grain-lineups?` and buttons `Allow as read`, `Allow as admin`, and `Deny`.
- **Proof.** Run `ORCA screenshot --page "$PAGE_ID"` and copy the PNG to `$EVIDENCE_DIR/api-health-and-mcp/oauth-consent.png`. Save all `curl` outputs into `$EVIDENCE_DIR/api-health-and-mcp/`.

## Gotchas

- `/mcp` requires `Accept: application/json, text/event-stream` and may reply as Server-Sent Events (`data: {...}`). Strip the leading `data:` line before parsing JSON.
- The `/api/*` handler caches responses in-isolate for 5 minutes keyed by normalized params, except `/api/health`, which recomputes `missed_weekdays` on every request from `?at=`.
- `DEV_LOGIN=true` and `INGEST_TOKEN` work only on loopback hostnames (`127.0.0.1`, `localhost`, `[::1]`). Running this recipe against a non-loopback host will not offer local dev buttons on `/authorize`.
- Do not call `run_ingest` or `POST /ingest` during offline verification because those hit live NABSA and MAGyP servers over the network.
