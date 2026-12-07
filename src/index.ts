import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./mcp.ts";
import { type Env, runAdapters } from "./ingest.ts";
import { listReports } from "./queries.ts";
import { renderPage } from "./page.ts";

/** Constant-time Bearer check. An unset secret never matches. */
function bearer(req: Request, secret: string | undefined) {
  if (!secret) return false;
  const enc = new TextEncoder();
  const got = enc.encode(req.headers.get("authorization") ?? ""), want = enc.encode(`Bearer ${secret}`);
  return got.byteLength === want.byteLength && crypto.subtle.timingSafeEqual(got, want);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname === "/mcp") {
      // MCP_TOKEN is a wrangler secret (.dev.vars locally). Without it the endpoint stays closed.
      if (!bearer(req, env.MCP_TOKEN)) return new Response("unauthorized\n", { status: 401, headers: { "www-authenticate": 'Bearer realm="grain-lineups"' } });
      return createMcpHandler(() => createServer(env.DB), { route: "/mcp" })(req, env, ctx);
    }
    if (url.pathname === "/" && req.method === "GET") return renderPage(env.DB, url);
    if (url.pathname === "/reports") return Response.json(await listReports(env.DB, url.searchParams.get("source") ?? undefined));
    // Manual ingestion (backfill / local dev). Disabled unless INGEST_TOKEN is set; the cron does not need it.
    if (url.pathname === "/ingest" && req.method === "POST" && bearer(req, env.INGEST_TOKEN)) {
      const ids = (url.searchParams.get("sources") ?? env.ENABLED_SOURCES).split(",").map((s) => s.trim()).filter(Boolean);
      return Response.json(await runAdapters(env, ids));
    }
    return new Response("grain-lineups: line-up page at /, MCP at /mcp (Bearer token), report versions at /reports\n", { status: 404 });
  },
  async scheduled(_ctrl, env, ctx) {
    const ids = env.ENABLED_SOURCES.split(",").map((s) => s.trim()).filter(Boolean);
    ctx.waitUntil(runAdapters(env, ids).then((r) => console.log(JSON.stringify(r))));
  },
} satisfies ExportedHandler<Env>;
