import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./mcp.ts";
import { type Env, runAdapters } from "./ingest.ts";
import { listReports } from "./queries.ts";

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname === "/mcp") return createMcpHandler(() => createServer(env.DB), { route: "/mcp" })(req, env, ctx);
    if (url.pathname === "/reports") return Response.json(await listReports(env.DB, url.searchParams.get("source") ?? undefined));
    // Manual ingestion (backfill / local dev). Disabled unless INGEST_TOKEN is set; the cron does not need it.
    if (url.pathname === "/ingest" && req.method === "POST" && env.INGEST_TOKEN && req.headers.get("authorization") === `Bearer ${env.INGEST_TOKEN}`) {
      const ids = (url.searchParams.get("sources") ?? env.ENABLED_SOURCES).split(",").map((s) => s.trim()).filter(Boolean);
      return Response.json(await runAdapters(env, ids));
    }
    return new Response("grain-lineups: MCP at /mcp, report versions at /reports\n", { status: 404 });
  },
  async scheduled(_ctrl, env, ctx) {
    const ids = env.ENABLED_SOURCES.split(",").map((s) => s.trim()).filter(Boolean);
    ctx.waitUntil(runAdapters(env, ids).then((r) => console.log(JSON.stringify(r))));
  },
} satisfies ExportedHandler<Env>;
