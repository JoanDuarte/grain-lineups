import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./mcp.ts";
import { type Env, runAdapters } from "./ingest.ts";
import { clearApiCache, handleApi } from "./api.ts";
import { generateWeeklyNote } from "./note.ts";
import type { Adapter } from "./core.ts";
import { nabsa } from "./adapters/nabsa.ts";
import { magyp } from "./adapters/magyp.ts";
import { AUTH_PATHS, type AuthEnv, type AuthProps, bearer, isLoopback, oauthProvider } from "./auth.ts";
export { bearer } from "./auth.ts";
import { cronSummary, log, outcome } from "./log.ts";


const JSON_HEADERS = { "x-content-type-options": "nosniff" };
const fail = (status: number, error: string) => Response.json({ error }, { status, headers: JSON_HEADERS });

type AppEnv = Env & AuthEnv & { ASSETS?: Fetcher; API_LIMITER?: RateLimit; MCP_LIMITER?: RateLimit };

/** Per-IP limit (wrangler.jsonc "ratelimits"). No binding: no limit. */
async function limited(req: Request, limiter: RateLimit | undefined) {
  if (!limiter) return false;
  return !(await limiter.limit({ key: req.headers.get("cf-connecting-ip") ?? "unknown" })).success;
}
const tooMany = () => Response.json({ error: "too many requests" }, { status: 429, headers: { "retry-after": "60" } });

/**
 * The app Worker. `registry` is the set of adapters it may run: the deployed app gets NABSA and MAGyP only (the default
 * export below), so Williams code is never in its bundle; `src/local.ts` passes all adapters for local dev.
 * The web app (web/, built to web/dist) is served by Workers static assets; these paths reach the Worker first.
 */
export function makeApp(registry: Record<string, Adapter>) {
  // "nabsa,magyp" -> adapters. Unknown ids are ignored (the list comes from a var or a token-protected request).
  const adapters = (ids: string) => ids.split(",").map((s) => s.trim()).filter((id) => id in registry).map((id) => registry[id]);
  // /mcp behind OAuth: the provider checks the token, then this handler gets the role the IdP gave (src/auth.ts).
  const mcp: ExportedHandler<AppEnv> = {
    fetch(req, env, ctx) {
      const role = ((ctx as ExecutionContext & { props?: AuthProps }).props)?.role;
      if (role !== "read" && role !== "admin") return fail(403, "no role");
      const reqId = req.headers.get("x-request-id") ?? undefined;
      return createMcpHandler(() => createServer(env, { admin: role === "admin", adapters, reqId }), { route: "/mcp" })(req as Request, env, ctx);
    },
  };
  return {
  async fetch(req, env, ctx) {
    const t0 = Date.now();
    const reqId = req.headers.get("cf-ray") ?? crypto.randomUUID();
    const path = new URL(req.url).pathname;
    let res: Response;
    try {
      const headers = new Headers(req.headers);
      headers.set("x-request-id", reqId);
      res = await route(new Request(req, { headers }), env, ctx, mcp);
    } catch (e) {
      // Never show stack traces, SQL or paths to the client; the detail goes to the Worker logs.
      log({ event: "exception", req_id: reqId, route: path, error: String(e instanceof Error ? e.stack ?? e.message : e) });
      res = fail(500, "internal error");
    }
    // Path only: query strings carry OAuth codes and state on /authorize and /callback. Static files are not logged.
    if (path.startsWith("/api/") || path === "/mcp" || path === "/ingest" || AUTH_PATHS.includes(path) || path.startsWith("/.well-known/") || res.status >= 500) {
      log({ event: "request", req_id: reqId, method: req.method, route: path, status: res.status, ms: Date.now() - t0, outcome: outcome(res.status) });
    }
    if (res.status === 101 || res.headers.get("x-request-id")) return res;
    const out = new Response(res.body, res);
    out.headers.set("x-request-id", reqId);
    return out;
  },
  async scheduled(_ctrl, env, ctx) {
    ctx.waitUntil(runAdapters(env, adapters(env.ENABLED_SOURCES)).then((ingest) => log({ event: "cron", ...cronSummary(ingest), ingest })));
  },
} satisfies ExportedHandler<AppEnv>;

  async function route(req: Request, env: AppEnv, ctx: ExecutionContext, mcp: ExportedHandler<AppEnv>): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/mcp" || AUTH_PATHS.includes(url.pathname) || url.pathname.startsWith("/.well-known/oauth-")) {
      // Before the provider: failed tokens and open client registration (a KV write) count against the limit too.
      if (await limited(req, env.MCP_LIMITER)) return tooMany();
      return oauthProvider(url.origin, mcp).fetch(req, env, ctx);
    }
    // Local backfill with a static token (localhost only; in production a Lineups.Admin user runs run_ingest over MCP).
    if (req.method === "POST" && isLoopback(url) && (await bearer(req, env.INGEST_TOKEN))) {
      clearApiCache();
      if (url.pathname === "/ingest") {
        return Response.json(await runAdapters(env, adapters(url.searchParams.get("sources") ?? env.ENABLED_SOURCES)));
      }
      if (url.pathname === "/api/note/generate") return Response.json(await generateWeeklyNote(env.DB, { apiKey: env.AI_GATEWAY_API_KEY, modelId: env.NOTE_MODEL }));
    }
    if (url.pathname.startsWith("/api/")) {
      if (await limited(req, env.API_LIMITER)) return tooMany();
      if (req.method !== "GET" && req.method !== "HEAD") return fail(405, "method not allowed");
      return (await handleApi(env.DB, url)) ?? fail(404, "not found");
    }
    if (env.ASSETS && (req.method === "GET" || req.method === "HEAD")) return env.ASSETS.fetch(req);
    return new Response("grain-lineups: web app at /, JSON at /api/*, MCP at /mcp (OAuth)\n", { status: 404 });
  }
}

export default makeApp({ nabsa, magyp });
