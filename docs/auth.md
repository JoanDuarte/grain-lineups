# Signing in to the MCP server

`/mcp` is protected with OAuth 2.1, the way the MCP specification expects. Claude (claude.ai connectors, Claude Code), the MCP Inspector and any compliant client find the sign-in on their own: they get a `401`, read `/.well-known/oauth-protected-resource/mcp`, register (dynamic registration or a Client ID Metadata Document) and send the user through `/authorize` with PKCE.

The Worker is the authorization server the clients see (`@cloudflare/workers-oauth-provider`, state in the `OAUTH_KV` namespace, tokens stored only as hashes). It does not keep users or passwords: `/authorize` sends people to the company's identity provider over OpenID Connect, and the role comes back from there.

```
Claude ──401──▶ discovery ──▶ /register ──▶ /authorize (consent) ──▶ Entra ID sign-in ──▶ /callback
                                                                                              │ id_token: signature (JWKS), iss, aud, exp, nonce
                                                                                              ▼ roles claim → read | admin
Claude ◀── access token (1 h) + refresh token (7 days), scope lineups:read [lineups:admin] ◀──┘
```

## Roles

| IdP app role | Scopes | MCP tools |
|---|---|---|
| `Lineups.Read` | `lineups:read` | All the query tools (`search_lineup`, `changes_since_last_report`, `totals`, … `weekly_note`) |
| `Lineups.Admin` | `lineups:read lineups:admin` | The same, plus `run_ingest` (fetch and store the publications now) and `generate_weekly_note` |
| none | — | Refused at sign-in (`access_denied`) |

- **The role comes from the IdP, not from the client.** A client that asks for `lineups:admin` gets what the user's role allows and nothing more (`test/auth.test.ts`).
- **No role, no access.** Being able to sign in to the tenant is not enough: the user must be assigned to the app.
- **Role changes take effect on the next sign-in.** A role removed in the IdP stops working when the refresh token expires (7 days at most). To cut access at once, delete the user's grants in `OAUTH_KV`.
- **The cron is unchanged.** The private Worker has no HTTP surface. The admin tools are the only way the public Worker writes to D1.

## Plugging in Microsoft Entra ID

1. **Register the app.** Entra admin center → *App registrations* → *New registration*, name `grain-lineups`, *Accounts in this organizational directory only*. Redirect URI: platform *Web*, `https://<your-worker>/callback` (for example `https://grain-lineups.joanduarte.workers.dev/callback`).
2. **Create a secret.** *Certificates & secrets* → *New client secret*.
3. **Define the roles.** *App roles* → *Create app role*: display name `Lineups read`, allowed member types *Users/Groups*, value `Lineups.Read`. Create a second one with the value `Lineups.Admin`.
4. **Assign people.** *Enterprise applications* → `grain-lineups`:
   - *Properties*: set *Assignment required* to Yes.
   - *Users and groups*: assign a group to each role. Entra puts the assigned values in the `roles` claim of the id_token.
5. **Configure the Worker.** Use the tenant ID, not `common`, so the issuer is fixed:

   ```sh
   printf '%s' 'https://login.microsoftonline.com/<tenant-id>/v2.0' | npx wrangler secret put OIDC_ISSUER
   printf '%s' '<application-client-id>' | npx wrangler secret put OIDC_CLIENT_ID
   <command that prints the client secret> | npx wrangler secret put OIDC_CLIENT_SECRET
   ```

6. **Connect.**
   - In claude.ai: *Settings → Connectors → Add custom connector*, URL `https://<your-worker>/mcp`.
   - In Claude Code: `claude mcp add --transport http grain-lineups https://<your-worker>/mcp`, then `/mcp` to sign in.

Any other OIDC provider works the same way (Okta, Auth0, Keycloak, Google Workspace with a role claim), as long as it:
- publishes `/.well-known/openid-configuration`;
- signs id_tokens with RS256;
- puts the role values in a `roles` claim.

Until the three `OIDC_*` values are set, `/authorize` answers `503` and nobody can get an OAuth token. Meanwhile `/mcp` keeps accepting the static `MCP_TOKEN` secret as a Bearer token with the read role (the query tools), so a deployment works before the Entra app exists. Once all three are set, `MCP_TOKEN` is ignored outside localhost.

## Trying it locally

`.dev.vars` (copied from `.dev.vars.example`) sets `DEV_LOGIN=true`. On `localhost` only:

- The consent page offers **Allow as read** and **Allow as admin** instead of the IdP. The full OAuth flow is the same, so the MCP Inspector (`npx @modelcontextprotocol/inspector`, URL `http://localhost:8787/mcp`) and Claude Code can be tested end to end.
- `Authorization: Bearer local-mcp-token` is accepted as an admin token, for `curl` and scripts.
- `POST /ingest` with `INGEST_TOKEN` still runs a manual backfill.

None of the three works as an admin shortcut on any other host, even if the variables were set in production (`devMode()` in `src/auth.ts` needs a loopback hostname). `test/auth.test.ts` checks this.

## Moving the live Worker from the Bearer token

The live Worker runs this code in compatibility mode: no `OIDC_*` secrets, so `MCP_TOKEN` still works (read role).

1. Set the three `OIDC_*` secrets (above). From that moment `/mcp` takes only OAuth tokens; no redeploy needed.
2. Delete the old secret, which is now ignored: `npx wrangler secret delete MCP_TOKEN`.
4. Clients that used the header connect again without it and sign in.
