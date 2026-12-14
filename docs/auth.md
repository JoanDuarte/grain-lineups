# Signing in to the MCP server

`/mcp` uses OAuth 2.1 (`@cloudflare/workers-oauth-provider`, state in `OAUTH_KV`, tokens stored as hashes). Clients get a `401`, read `/.well-known/oauth-protected-resource/mcp`, register (DCR or CIMD), and authorize through `/authorize` with PKCE. The Worker keeps no users or passwords: `/authorize` delegates sign-in to the company's OIDC identity provider and maps its `roles` claim.

```
Claude ──401──▶ discovery ──▶ /register ──▶ /authorize (consent) ──▶ Entra ID sign-in ──▶ /callback
                                                                                              │ id_token: signature (JWKS), iss, aud, exp, nonce
                                                                                              ▼ roles claim → read | admin
Claude ◀── access token (1 h) + refresh token (7 days), scope lineups:read [lineups:admin] ◀──┘
```

## Roles

| IdP app role | Scopes | MCP tools |
|---|---|---|
| `Lineups.Read` | `lineups:read` | All query tools (`search_lineup` … `weekly_note`) |
| `Lineups.Admin` | `lineups:read lineups:admin` | Same, plus `run_ingest` and `generate_weekly_note` |
| none | — | Refused at sign-in (`access_denied`) |

- Roles come strictly from the IdP, never from the scopes a client requests. Users without an assigned app role cannot sign in.
- A role removed in the IdP takes effect when the refresh token expires (7 days at most). To revoke access immediately, delete the user's grants in `OAUTH_KV`.

## Plugging in Microsoft Entra ID

1. **Register the app.** Entra admin center → *App registrations* → *New registration*, name `grain-lineups`, *Accounts in this organizational directory only*. Redirect URI: platform *Web*, `https://<your-worker>/callback` (for example `https://grain-lineups.joanduarte.workers.dev/callback`).
2. **Create a secret.** *Certificates & secrets* → *New client secret*.
3. **Define the roles.** *App roles* → *Create app role*: display name `Lineups read`, allowed member types *Users/Groups*, value `Lineups.Read`. Create a second one with value `Lineups.Admin`.
4. **Assign people.** *Enterprise applications* → `grain-lineups`:
   - *Properties*: set *Assignment required* to Yes.
   - *Users and groups*: assign a group to each role so Entra includes the values in the `roles` claim of `id_token`.
5. **Configure the Worker.** Use the tenant ID, not `common`, so the issuer is fixed:

   ```sh
   printf '%s' 'https://login.microsoftonline.com/<tenant-id>/v2.0' | npx wrangler secret put OIDC_ISSUER
   printf '%s' '<application-client-id>' | npx wrangler secret put OIDC_CLIENT_ID
   <command that prints the client secret> | npx wrangler secret put OIDC_CLIENT_SECRET
   ```

6. **Connect.**
   - claude.ai: *Settings → Connectors → Add custom connector*, URL `https://<your-worker>/mcp`.
   - Claude Code: `claude mcp add --transport http grain-lineups https://<your-worker>/mcp`, then `/mcp` to sign in.

Any OIDC provider works (Okta, Auth0, Keycloak, Google Workspace with a role claim) if it publishes `/.well-known/openid-configuration`, signs `id_token` with RS256, and puts role values in a `roles` claim.

Until all three `OIDC_*` secrets are set, `/authorize` returns `503` and `/mcp` accepts the static `MCP_TOKEN` secret as a read Bearer token (compatibility mode). Once all three are set, `MCP_TOKEN` is ignored outside localhost.

## Trying it locally

Copy `.dev.vars.example` to `.dev.vars` (`DEV_LOGIN=true`). On loopback hosts only (`localhost`, `127.0.0.1`, `[::1]`):

- `/authorize` offers **Allow as read** and **Allow as admin** for testing MCP clients such as `npx @modelcontextprotocol/inspector` (`http://localhost:8787/mcp`).
- `Authorization: Bearer local-mcp-token` acts as an admin token on `/mcp`.
- `POST /ingest` accepts `INGEST_TOKEN` for local backfills.

## Moving the live Worker from the Bearer token

The live Worker runs in compatibility mode (no `OIDC_*` secrets, `MCP_TOKEN` read-only).

1. Set the three `OIDC_*` secrets above; `/mcp` switches to OAuth immediately with no redeploy.
2. Delete the unused secret: `npx wrangler secret delete MCP_TOKEN`.
3. Reconnect clients without the Bearer header and sign in.
