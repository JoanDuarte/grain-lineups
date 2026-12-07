import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./mcp.ts";
import { type Env, runAdapters } from "./ingest.ts";
import { handleApi } from "./api.ts";
import { generateWeeklyNote } from "./note.ts";
import type { Adapter } from "./core.ts";
import { nabsa } from "./adapters/nabsa.ts";
import { magyp } from "./adapters/magyp.ts";

/** Constant-time Bearer check. An unset secret never matches. */
export function bearer(req: Request, secret: string | undefined) {
  if (!secret) return false;
  const enc = new TextEncoder();
  const got = enc.encode(req.headers.get("authorization") ?? ""), want = enc.encode(`Bearer ${secret}`);
  return got.byteLength === want.byteLength && crypto.subtle.timingSafeEqual(got, want);
}

type AppEnv = Env & { ASSETS?: Fetcher };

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
    const url = new URL(req.url);
    if (url.pathname === "/mcp") {
      // MCP_TOKEN is a wrangler secret (.dev.vars locally). Without it the endpoint stays closed.
      if (!bearer(req, env.MCP_TOKEN)) return new Response("unauthorized\n", { status: 401, headers: { "www-authenticate": 'Bearer realm="grain-lineups"' } });
      return createMcpHandler(() => createServer(env.DB), { route: "/mcp" })(req, env, ctx);
    }
    // Manual ingestion and note generation (backfill / local dev). Disabled unless INGEST_TOKEN is set.
    if (req.method === "POST" && bearer(req, env.INGEST_TOKEN)) {
      if (url.pathname === "/ingest") {
        return Response.json(await runAdapters(env, adapters(url.searchParams.get("sources") ?? env.ENABLED_SOURCES)));
      }
      if (url.pathname === "/api/note/generate") return Response.json(await generateWeeklyNote(env.DB, { apiKey: env.AI_GATEWAY_API_KEY, modelId: env.NOTE_MODEL }));
    }
    if (req.method === "GET" && url.pathname.startsWith("/api/")) {
      const res = await handleApi(env.DB, url);
      if (res) return res;
    }
    if (env.ASSETS && req.method === "GET") return env.ASSETS.fetch(req);
    return new Response("grain-lineups: web app at /, JSON at /api/*, MCP at /mcp (Bearer token)\n", { status: 404 });
  },
  async scheduled(_ctrl, env, ctx) {
    ctx.waitUntil(runAdapters(env, adapters(env.ENABLED_SOURCES)).then((r) => console.log(JSON.stringify(r))));
  },
} satisfies ExportedHandler<AppEnv>;
}

export default makeApp({ nabsa, magyp });
