// OAuth on /mcp (src/auth.ts): the full flow an MCP client runs (Claude, the Inspector), roles from the IdP, and the
// dev shortcuts staying off outside localhost.
import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { SELF, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { makeApp } from "../src/index.ts";
import { type Jwks, roleFromClaims, verifyIdToken } from "../src/auth.ts";

const ORIGIN = "http://localhost";
const REDIRECT = "http://localhost:6274/oauth/callback";
type Fetch = (req: Request) => Promise<Response>;
// Each request from its own IP, so the per-IP rate limit (30/min on these paths) stays out of the way.
const fresh = (req: Request) => (req.headers.set("cf-connecting-ip", crypto.randomUUID()), req);
const viaSelf: Fetch = (req) => SELF.fetch(fresh(req));

const b64url = (b: ArrayBuffer | Uint8Array | string) =>
  btoa(typeof b === "string" ? b : String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const s256 = async (v: string) => b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)));
const cookies = (res: Response, jar: string[] = []) => [...jar, ...res.headers.getSetCookie().map((c) => c.split(";")[0])];

/** Register a client, open /authorize, press a consent button. Returns the response to that POST and the cookie jar. */
async function consent(f: Fetch, decision: string, scope = "lineups:read", origin = ORIGIN) {
  const reg: any = await (await f(new Request(`${origin}/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Test client", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" }) }))).json();
  const verifier = crypto.randomUUID() + crypto.randomUUID();
  const q = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: REDIRECT, scope, state: "st", code_challenge: await s256(verifier), code_challenge_method: "S256", resource: `${origin}/mcp` });
  const page = await f(new Request(`${origin}/authorize?${q}`));
  expect(page.status).toBe(200);
  const html = await page.text();
  const handle = html.match(/name="handle" value="([^"]+)"/)![1];
  const jar = cookies(page);
  const res = await f(new Request(`${origin}/authorize`, { method: "POST", redirect: "manual", headers: { cookie: jar.join("; "), "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ handle, decision }) }));
  return { res, jar: cookies(res, jar), clientId: reg.client_id as string, verifier, html };
}

async function token(f: Fetch, redirectTo: string, clientId: string, verifier: string, origin = ORIGIN) {
  const code = new URL(redirectTo).searchParams.get("code")!;
  const res = await f(new Request(`${origin}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: verifier, resource: `${origin}/mcp` }) }));
  expect(res.status).toBe(200);
  return (await res.json()) as { access_token: string; scope: string };
}

async function rpc(f: Fetch, accessToken: string, method: string, params: unknown = {}) {
  const res = await f(new Request(`${ORIGIN}/mcp`, { method: "POST", headers: { host: "localhost", authorization: `Bearer ${accessToken}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
  const text = await res.text();
  return { status: res.status, body: res.ok ? JSON.parse(text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data:"))!.slice(5)) : text };
}
const toolNames = async (f: Fetch, t: string) => { const r = await rpc(f, t, "tools/list"); if (r.status !== 200) throw new Error(`${r.status} ${r.body}`); return r.body.result.tools.map((x: any) => x.name) as string[]; };

describe("OAuth: discovery a connector needs", () => {
  it("answers 401 with the resource metadata, and publishes both metadata documents", async () => {
    const res = await SELF.fetch(`${ORIGIN}/mcp`, { method: "POST", body: "{}" });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("resource_metadata=");
    const prm: any = await (await SELF.fetch(`${ORIGIN}/.well-known/oauth-protected-resource/mcp`)).json();
    expect(prm).toMatchObject({ resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN], scopes_supported: ["lineups:read"] });
    const as: any = await (await SELF.fetch(`${ORIGIN}/.well-known/oauth-authorization-server`)).json();
    expect(as).toMatchObject({ authorization_endpoint: `${ORIGIN}/authorize`, token_endpoint: `${ORIGIN}/token`, registration_endpoint: `${ORIGIN}/register`, code_challenge_methods_supported: ["S256"] });
  });
});

describe("OAuth: local dev sign-in (DEV_LOGIN, localhost only)", () => {
  it("read gets the query tools only; admin also gets ingest and the note", async () => {
    const r = await consent(viaSelf, "read", "lineups:read lineups:admin"); // asking for admin does not grant it
    expect(r.res.status).toBe(302);
    const read = await token(viaSelf, r.res.headers.get("location")!, r.clientId, r.verifier);
    expect(read.scope).toBe("lineups:read");
    const readTools = await toolNames(viaSelf, read.access_token);
    expect(readTools).toContain("search_lineup");
    expect(readTools).not.toContain("run_ingest");
    const call = await rpc(viaSelf, read.access_token, "tools/call", { name: "run_ingest", arguments: {} });
    expect(call.body.result?.isError ?? !!call.body.error).toBe(true);

    const a = await consent(viaSelf, "admin");
    const admin = await token(viaSelf, a.res.headers.get("location")!, a.clientId, a.verifier);
    expect(admin.scope).toBe("lineups:read lineups:admin");
    expect(await toolNames(viaSelf, admin.access_token)).toEqual(expect.arrayContaining(["search_lineup", "run_ingest", "generate_weekly_note"]));
  });

  it("deny sends access_denied back to the client", async () => {
    const r = await consent(viaSelf, "deny");
    expect(new URL(r.res.headers.get("location")!).searchParams.get("error")).toBe("access_denied");
  });

  it("returns 400 on non-form POST /authorize and denies decision=approve when OIDC is unset", async () => {
    const nonForm = await viaSelf(new Request(`${ORIGIN}/authorize`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    expect(nonForm.status).toBe(400);

    const approveInDev = await consent(viaSelf, "approve");
    expect(approveInDev.res.status).toBe(302);
    expect(new URL(approveInDev.res.headers.get("location")!).searchParams.get("error")).toBe("access_denied");
  });
});

describe("OAuth: dev shortcuts are off on a real host", () => {
  const HOST = "https://lineups.example.com";
  const onHost: Fetch = (req) => { const u = new URL(req.url); return viaSelf(new Request(`${HOST}${u.pathname}${u.search}`, req)); };
  it("no IdP configured (compatibility mode): MCP_TOKEN is a read token, wrong token 401, no sign-in, no ingest", async () => {
    const tools = await toolNames(onHost, "test-mcp-token");
    expect(tools).toContain("search_lineup");
    expect(tools).not.toContain("run_ingest"); // read, not the localhost admin shortcut
    expect((await SELF.fetch(`${HOST}/mcp`, { method: "POST", headers: { authorization: "Bearer wrong-token" }, body: "{}" })).status).toBe(401);
    expect((await SELF.fetch(`${HOST}/authorize?response_type=code`)).status).toBe(503);
    expect((await SELF.fetch(`${HOST}/ingest`, { method: "POST", headers: { authorization: "Bearer test-mcp-token" } })).status).not.toBe(200);
  });
});

// A fake company IdP: discovery, token endpoint and JWKS answered in-process, id_tokens signed with a test key.
async function fakeIdp(claims: Record<string, unknown>) {
  const ISS = "https://login.example.com/tenant/v2.0";
  const keys = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwks: Jwks = { keys: [{ ...((await crypto.subtle.exportKey("jwk", keys.publicKey)) as JsonWebKey), kid: "k1" }] };
  const sign = async (payload: Record<string, unknown>) => {
    const body = `${b64url(JSON.stringify({ alg: "RS256", kid: "k1" }))}.${b64url(JSON.stringify(payload))}`;
    return `${body}.${b64url(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keys.privateKey, new TextEncoder().encode(body)))}`;
  };
  let nonce = "";
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== "https://login.example.com") return real(input as RequestInfo, init);
    if (url.pathname.endsWith("/openid-configuration")) return Response.json({ issuer: ISS, authorization_endpoint: "https://login.example.com/authorize", token_endpoint: "https://login.example.com/token", jwks_uri: "https://login.example.com/keys" });
    if (url.pathname === "/keys") return Response.json(jwks);
    if (url.pathname === "/token") return Response.json({ id_token: await sign({ iss: ISS, aud: "app-id", sub: "user:1", exp: Date.now() / 1000 + 300, nonce, ...claims }) });
    return new Response("?", { status: 404 });
  });
  const app = makeApp({});
  const idpEnv = { ...env, DEV_LOGIN: "false", OIDC_ISSUER: ISS, OIDC_CLIENT_ID: "app-id", OIDC_CLIENT_SECRET: "s" };
  const f: Fetch = async (req) => {
    const ctx = createExecutionContext();
    const res = await app.fetch(fresh(req) as any, idpEnv as any, ctx);
    await waitOnExecutionContext(ctx);
    return res;
  };
  /** Consent, follow the redirect to the IdP, come back to /callback as the IdP would. */
  const signIn = async () => {
    const r = await consent(f, "approve");
    const toIdp = new URL(r.res.headers.get("location")!);
    expect(toIdp.origin + toIdp.pathname).toBe("https://login.example.com/authorize");
    expect(toIdp.searchParams.get("code_challenge_method")).toBe("S256");
    nonce = toIdp.searchParams.get("nonce")!;
    const back = await f(new Request(`${ORIGIN}/callback?code=idp-code&state=${toIdp.searchParams.get("state")}`, { redirect: "manual", headers: { cookie: r.jar.join("; ") } }));
    return { back, ...r };
  };
  return { f, signIn, sign, jwks, ISS };
}

describe("OAuth: company IdP (OIDC, e.g. Microsoft Entra ID)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("maps the Lineups.Read app role to read, ignoring the admin scope the client asked for", async () => {
    const idp = await fakeIdp({ roles: ["Lineups.Read"] });
    const { back, clientId, verifier, html } = await idp.signIn();
    expect(html).not.toContain("Allow as admin"); // no dev buttons once a real IdP is in front
    expect(back.status).toBe(302);
    const t = await token(idp.f, back.headers.get("location")!, clientId, verifier);
    expect(t.scope).toBe("lineups:read");
    expect(await toolNames(idp.f, t.access_token)).not.toContain("run_ingest");
  });

  it("IdP configured: the static MCP_TOKEN no longer opens /mcp, only OAuth does", async () => {
    const idp = await fakeIdp({ roles: ["Lineups.Read"] });
    expect((await rpc(idp.f, "test-mcp-token", "tools/list")).status).toBe(401);
  });

  it("maps Lineups.Admin to admin", async () => {
    const idp = await fakeIdp({ roles: ["Lineups.Admin"] });
    const { back, clientId, verifier } = await idp.signIn();
    const t = await token(idp.f, back.headers.get("location")!, clientId, verifier);
    expect(await toolNames(idp.f, t.access_token)).toContain("run_ingest");
  });

  it("refuses a user with no app role (signed in, but not assigned to the app)", async () => {
    const idp = await fakeIdp({});
    const { back } = await idp.signIn();
    expect(new URL(back.headers.get("location")!).searchParams.get("error")).toBe("access_denied");
  });

  it("verifyIdToken rejects a tampered, foreign, expired or replayed token", async () => {
    const idp = await fakeIdp({});
    const ok = { iss: idp.ISS, aud: "app-id", sub: "u", exp: Date.now() / 1000 + 300, nonce: "n" };
    const check = { issuer: idp.ISS, clientId: "app-id", nonce: "n", jwks: idp.jwks };
    expect(await verifyIdToken(await idp.sign(ok), check)).toMatchObject({ sub: "u" });
    const good = await idp.sign(ok);
    const [h, , s] = good.split(".");
    const cases: [string, string][] = [
      ["tampered payload", `${h}.${b64url(JSON.stringify({ ...ok, roles: ["Lineups.Admin"] }))}.${s}`],
      ["wrong audience", await idp.sign({ ...ok, aud: "other-app" })],
      ["wrong issuer", await idp.sign({ ...ok, iss: "https://evil.example.com" })],
      ["expired", await idp.sign({ ...ok, exp: Date.now() / 1000 - 3600 })],
      ["wrong nonce", await idp.sign({ ...ok, nonce: "replayed" })],
      ["alg none", `${b64url(JSON.stringify({ alg: "none", kid: "k1" }))}.${b64url(JSON.stringify(ok))}.`],
      ["four-part jwt", `${good}.extra`],
      ["missing sub", await idp.sign({ iss: idp.ISS, aud: "app-id", exp: Date.now() / 1000 + 300, nonce: "n" })],
      ["blank sub", await idp.sign({ ...ok, sub: "   " })],
      ["garbage", "not-a-jwt"],
    ];
    for (const [name, t] of cases) await expect(verifyIdToken(t, check), name).rejects.toThrow();
  });

  it("roleFromClaims: admin wins, unknown roles give nothing", () => {
    expect(roleFromClaims({ roles: ["Lineups.Read", "Lineups.Admin"] })).toBe("admin");
    expect(roleFromClaims({ roles: ["Lineups.Read"] })).toBe("read");
    expect(roleFromClaims({ roles: ["Other"] })).toBeNull();
    expect(roleFromClaims({ roles: "Lineups.Admin" })).toBeNull();
    expect(roleFromClaims({})).toBeNull();
  });
});
