import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./mcp.ts";
import { type Env, runAdapters } from "./ingest.ts";
import { clearApiCache, handleApi } from "./api.ts";
import { generateWeeklyNote } from "./note.ts";
import type { Adapter } from "./core.ts";
import { nabsa } from "./adapters/nabsa.ts";
import { magyp } from "./adapters/magyp.ts";

/** Constant-time Bearer check over SHA-256 digests (equal length, so the token's length does not leak). An unset secret never matches. */
export async function bearer(req: Request, secret: string | undefined) {
  if (!secret) return false;
  const h = async (s: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return crypto.subtle.timingSafeEqual(await h(req.headers.get("authorization") ?? ""), await h(`Bearer ${secret}`));
}

const JSON_HEADERS = { "x-content-type-options": "nosniff" };
const fail = (status: number, error: string) => Response.json({ error }, { status, headers: JSON_HEADERS });

type AppEnv = Env & { ASSETS?: Fetcher; API_LIMITER?: RateLimit; MCP_LIMITER?: RateLimit };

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
  return {
  async fetch(req, env, ctx) {
    try {
      return await route(req, env, ctx);
    } catch (e) {
      // Never show stack traces, SQL or paths to the client; the detail goes to the Worker logs.
      console.error(e);
      return fail(500, "internal error");
    }
  },
  async scheduled(_ctrl, env, ctx) {
    ctx.waitUntil(runAdapters(env, adapters(env.ENABLED_SOURCES)).then((r) => console.log(JSON.stringify(r))));
  },
} satisfies ExportedHandler<AppEnv>;

  async function route(req: Request, env: AppEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/mcp") {
      if (await limited(req, env.MCP_LIMITER)) return tooMany();
      // MCP_TOKEN is a wrangler secret (.dev.vars locally). Without it the endpoint stays closed.
      if (!(await bearer(req, env.MCP_TOKEN))) return new Response("unauthorized\n", { status: 401, headers: { "www-authenticate": 'Bearer realm="grain-lineups"' } });
      return createMcpHandler(() => createServer(env.DB), { route: "/mcp" })(req, env, ctx);
    }
    // Manual ingestion and note generation (backfill / local dev). Disabled unless INGEST_TOKEN is set.
    if (req.method === "POST" && (await bearer(req, env.INGEST_TOKEN))) {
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
    return new Response("grain-lineups: web app at /, JSON at /api/*, MCP at /mcp (Bearer token)\n", { status: 404 });
  }
}

export default makeApp({ nabsa, magyp });
