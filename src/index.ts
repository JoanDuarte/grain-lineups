import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./mcp.ts";
import { type Env, runAdapters } from "./ingest.ts";
import { handleApi } from "./api.ts";
import { generateWeeklyNote } from "./note.ts";

/** Constant-time Bearer check. An unset secret never matches. */
export function bearer(req: Request, secret: string | undefined) {
  if (!secret) return false;
  const enc = new TextEncoder();
  const got = enc.encode(req.headers.get("authorization") ?? ""), want = enc.encode(`Bearer ${secret}`);
  return got.byteLength === want.byteLength && crypto.subtle.timingSafeEqual(got, want);
}

type AppEnv = Env & { ASSETS?: Fetcher };

// The web app (web/, built to web/dist) is served by Workers static assets; these paths reach the Worker first.
export default {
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
        const ids = (url.searchParams.get("sources") ?? env.ENABLED_SOURCES).split(",").map((s) => s.trim()).filter(Boolean);
        return Response.json(await runAdapters(env, ids));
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
    const ids = env.ENABLED_SOURCES.split(",").map((s) => s.trim()).filter(Boolean);
    ctx.waitUntil(runAdapters(env, ids).then((r) => console.log(JSON.stringify(r))));
  },
} satisfies ExportedHandler<AppEnv>;
