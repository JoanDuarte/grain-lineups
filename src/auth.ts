// OAuth 2.1 in front of /mcp (docs/auth.md). This Worker is the authorization server MCP clients see (discovery,
// dynamic registration, CIMD, PKCE, tokens: @cloudflare/workers-oauth-provider) and signs people in with the company's
// OIDC identity provider (Microsoft Entra ID, or any OIDC IdP). The role comes from the IdP's app roles, never from what
// the client asks for: Lineups.Read reads every query tool, Lineups.Admin also gets ingest and note generation.
// Local dev: DEV_LOGIN=true replaces the IdP with a "sign in as read/admin" page and accepts MCP_TOKEN as an admin Bearer
// token, both only on a loopback host. Compatibility: with no IdP configured, MCP_TOKEN works on any host as a read token.
import { AuthorizationError, CimdFetchError, OAuthProvider, authorizationErrorRedirect, type AuthRequest, type ConsentDescription, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";

export type Role = "read" | "admin";
export interface AuthProps { role: Role }
export const SCOPES: Record<Role, string[]> = { read: ["lineups:read"], admin: ["lineups:read", "lineups:admin"] };
/** App role values as defined in the IdP (Entra: App registration → App roles). No role, no access. */
export const IDP_ROLES: Record<Role, string> = { read: "Lineups.Read", admin: "Lineups.Admin" };
export const AUTH_PATHS = ["/authorize", "/callback", "/token", "/register"];

export interface AuthEnv {
  OAUTH_KV: KVNamespace;
  DEV_LOGIN?: string;
  MCP_TOKEN?: string;
  OIDC_ISSUER?: string;
  OIDC_CLIENT_ID?: string;
  OIDC_CLIENT_SECRET?: string;
}

export const isLoopback = (url: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
/** Dev shortcuts (dev sign-in, static tokens) need the var AND a loopback host. */
export const devMode = (env: { DEV_LOGIN?: string }, url: URL) => env.DEV_LOGIN === "true" && isLoopback(url);

/** The IdP settings, or null while any of the three is missing (then /mcp falls back to MCP_TOKEN: oauthProvider). */
export const oidcConfig = (env: AuthEnv) =>
  env.OIDC_ISSUER && env.OIDC_CLIENT_ID && env.OIDC_CLIENT_SECRET ? { issuer: env.OIDC_ISSUER, clientId: env.OIDC_CLIENT_ID, secret: env.OIDC_CLIENT_SECRET } : null;

export function roleFromClaims(claims: { roles?: unknown }): Role | null {
  const roles = Array.isArray(claims.roles) ? claims.roles : [];
  return roles.includes(IDP_ROLES.admin) ? "admin" : roles.includes(IDP_ROLES.read) ? "read" : null;
}

const b64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const json = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes));

export interface Jwks { keys: (JsonWebKey & { kid?: string })[] }
export interface IdTokenCheck { issuer: string; clientId: string; nonce: string; jwks: Jwks; now?: number }

/** Verify an OIDC id_token: RS256 signature against the IdP's JWKS, then iss, aud, exp and nonce. Throws on any failure. */
export async function verifyIdToken(idToken: string, c: IdTokenCheck): Promise<Record<string, unknown>> {
  const [h, p, s] = idToken.split(".");
  if (!h || !p || !s) throw new Error("malformed id_token");
  const header = json(b64url(h));
  const claims = json(b64url(p));
  const jwk = c.jwks.keys.find((k) => k.kid === header.kid);
  if (header.alg !== "RS256" || !jwk) throw new Error("id_token: unknown key or algorithm");
  const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  if (!(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(s), new TextEncoder().encode(`${h}.${p}`)))) throw new Error("id_token: bad signature");
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const now = c.now ?? Date.now() / 1000;
  if (claims.iss !== c.issuer) throw new Error("id_token: wrong issuer");
  if (!aud.includes(c.clientId)) throw new Error("id_token: wrong audience");
  if (typeof claims.exp !== "number" || claims.exp < now - 60) throw new Error("id_token: expired");
  if (claims.nonce !== c.nonce) throw new Error("id_token: wrong nonce");
  return claims;
}

interface Discovery { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string }
const discovered = new Map<string, Discovery>();
async function discover(issuer: string): Promise<Discovery> {
  let d = discovered.get(issuer);
  if (!d) {
    const res = await fetch(`${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`);
    if (!res.ok) throw new Error(`OIDC discovery failed: ${res.status}`);
    d = (await res.json()) as Discovery;
    if (d.issuer !== issuer) throw new Error("OIDC discovery: issuer mismatch");
    discovered.set(issuer, d);
  }
  return d;
}

const s256 = async (v: string) => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v))))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const escape = (v: string) => v.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const text = (status: number, body: string) => new Response(body + "\n", { status, headers: { "content-type": "text/plain; charset=utf-8" } });
const redirect = (headers: Headers, to: string) => (headers.set("location", to), new Response(null, { status: 302, headers }));

function consentPage(d: ConsentDescription, handle: string, dev: boolean) {
  const buttons = dev
    ? `<p><b>Local dev sign-in</b> (no identity provider): choose a role.</p><button name="decision" value="read">Allow as read</button> <button name="decision" value="admin">Allow as admin</button>`
    : `<p>You will sign in with your company account next. Your role there decides what it can do: read the line-ups, or also run ingestion and the weekly note.</p><button name="decision" value="approve">Continue</button>`;
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>grain-lineups: authorize</title>
<body style="font:16px system-ui;max-width:34rem;margin:3rem auto;padding:0 1rem">
<h1>Allow ${escape(d.clientName)} to query grain-lineups?</h1>
<p>${d.clientDomain ? `Published by <b>${escape(d.clientDomain)}</b>.` : "This app registered itself; its name is not verified."} Access goes to <b>${escape(d.redirectHost)}</b>.</p>
${d.redirectIsLoopback ? "<p><b>This sends access to an app on your computer.</b> Continue only if you just started signing in from it.</p>" : ""}
<form method="post"><input type="hidden" name="handle" value="${escape(handle)}">${buttons} <button name="decision" value="deny">Deny</button></form>`;
}

async function grant(oauth: OAuthHelpers, request: AuthRequest, userId: string, role: Role, headers: Headers) {
  const props: AuthProps = { role };
  const { redirectTo } = await oauth.completeAuthorization({ request, userId: encodeURIComponent(userId), metadata: { role }, scope: SCOPES[role], props });
  return redirect(headers, redirectTo);
}

/** GET/POST /authorize and GET /callback (the IdP's redirect). Everything else the provider answers itself. */
async function authorizeRoutes(req: Request, env: AuthEnv & { OAUTH_PROVIDER: OAuthHelpers }): Promise<Response> {
  const url = new URL(req.url);
  const oauth = env.OAUTH_PROVIDER;
  const dev = devMode(env, url);
  const oidc = oidcConfig(env);
  try {
    if (url.pathname === "/authorize") {
      if (!dev && !oidc) return text(503, "sign-in is not configured (set OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET: docs/auth.md)");
      if (req.method === "GET") {
        const request = await oauth.parseAuthRequest(req);
        const details = await oauth.describeConsent(request);
        const consent = await oauth.beginConsent(request);
        consent.headers.set("content-type", "text/html; charset=utf-8");
        return new Response(consentPage(details, consent.handle, dev), { headers: consent.headers });
      }
      if (req.method !== "POST") return text(405, "method not allowed");
      const form = await req.formData();
      const handle = String(form.get("handle"));
      const decision = String(form.get("decision"));
      if (decision === "deny" || (decision !== "approve" && !(dev && (decision === "read" || decision === "admin")))) {
        return new Response(null, { status: 302, headers: (await oauth.denyConsent(req, handle)).headers });
      }
      const approved = await oauth.approveConsent(req, handle);
      if (decision !== "approve") return grant(oauth, approved.request, `dev-${decision}`, decision as Role, approved.headers);
      const d = await discover(oidc!.issuer);
      const verifier = crypto.randomUUID() + crypto.randomUUID();
      const nonce = crypto.randomUUID();
      const { state, headers } = await oauth.beginUpstream(approved.request, { data: { verifier, nonce }, headers: approved.headers });
      const to = new URL(d.authorization_endpoint);
      for (const [k, v] of Object.entries({ client_id: oidc!.clientId, response_type: "code", scope: "openid", redirect_uri: `${url.origin}/callback`, state, nonce, code_challenge: await s256(verifier), code_challenge_method: "S256" })) to.searchParams.set(k, v);
      return redirect(headers, to.href);
    }
    if (url.pathname === "/callback" && oidc) {
      const { request, data, headers } = await oauth.finishUpstream<{ verifier: string; nonce: string }>(req);
      const code = url.searchParams.get("code");
      if (!code) return redirect(headers, authorizationErrorRedirect(request, "access_denied"));
      const d = await discover(oidc.issuer);
      const res = await fetch(d.token_endpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: `${url.origin}/callback`, client_id: oidc.clientId, client_secret: oidc.secret, code_verifier: data.verifier }),
      });
      if (!res.ok) throw new Error(`OIDC token exchange failed: ${res.status}`);
      const { id_token } = (await res.json()) as { id_token?: string };
      const jwks = (await (await fetch(d.jwks_uri)).json()) as Jwks;
      const claims = await verifyIdToken(id_token ?? "", { issuer: oidc.issuer, clientId: oidc.clientId, nonce: data.nonce, jwks });
      const role = roleFromClaims(claims);
      if (!role) return redirect(headers, authorizationErrorRedirect(request, "access_denied", `no ${IDP_ROLES.read} or ${IDP_ROLES.admin} role assigned`));
      return grant(oauth, request, String(claims.sub), role, headers);
    }
  } catch (e) {
    if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
    if (e instanceof AuthorizationError) return text(400, escape(e.description));
    if (e instanceof CimdFetchError) return text(400, "this app could not be verified");
    throw e;
  }
  return text(404, "not found");
}

/** Constant-time Bearer check over SHA-256 digests (equal length, so the token's length does not leak). An unset secret never matches. */
export async function bearer(req: Request, secret: string | undefined) {
  if (!secret) return false;
  const h = async (s: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return crypto.subtle.timingSafeEqual(await h(req.headers.get("authorization") ?? ""), await h(`Bearer ${secret}`));
}

// The provider is bound to its resource URL, which differs per host (localhost, workers.dev, a Deploy-button copy).
const providers = new Map<string, OAuthProvider<any>>();
export function oauthProvider<E extends AuthEnv>(origin: string, mcp: ExportedHandler<E>): OAuthProvider<E> {
  let p = providers.get(origin);
  if (!p) {
    p = new OAuthProvider<E>({
      apiRoute: "/mcp",
      apiHandler: mcp as ExportedHandler<E> & Pick<Required<ExportedHandler<E>>, "fetch">,
      defaultHandler: { fetch: (req, env) => authorizeRoutes(req as Request, env as any) },
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/token",
      clientRegistrationEndpoint: "/register",
      clientIdMetadataDocumentEnabled: true,
      // The role is fixed at sign-in. Removing it in the IdP takes effect when the refresh token expires: a week at most.
      refreshTokenTTL: 7 * 24 * 3600,
      scopesSupported: SCOPES.admin,
      requiredScopes: SCOPES.read,
      resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin], resource_name: "grain-lineups" },
      // The static Bearer token MCP_TOKEN: admin on localhost with DEV_LOGIN; read (the query tools) on any host while no
      // IdP is configured, so a deployment keeps today's token until the Entra app exists. Once OIDC is set, only OAuth.
      resolveExternalToken: async ({ token, request, env }) => {
        if (!token || !(await bearer(request, env.MCP_TOKEN))) return null;
        const role: Role | null = devMode(env, new URL(request.url)) ? "admin" : oidcConfig(env) ? null : "read";
        return role ? { props: { role } satisfies AuthProps, audience: `${origin}/mcp` } : null;
      },
    });
    providers.set(origin, p);
  }
  return p;
}
