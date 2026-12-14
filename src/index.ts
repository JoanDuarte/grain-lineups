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

async function limited(req: Request, limiter: RateLimit | undefined) {
  if (!limiter) return false;
  return !(await limiter.limit({ key: req.headers.get("cf-connecting-ip") ?? "unknown" })).success;
}
const tooMany = () => Response.json({ error: "too many requests" }, { status: 429, headers: { "retry-after": "60" } });

export function makeApp(registry: Record<string, Adapter>) {
  const adapters = (ids: string) => ids.split(",").map((s) => s.trim()).filter((id) => Object.hasOwn(registry, id)).map((id) => registry[id]);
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
      log({ event: "exception", req_id: reqId, route: path, error: String(e instanceof Error ? e.stack ?? e.message : e) });
      res = fail(500, "internal error");
    }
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
      if (await limited(req, env.MCP_LIMITER)) return tooMany();
      return oauthProvider(url.origin, mcp).fetch(req, env, ctx);
    }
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
