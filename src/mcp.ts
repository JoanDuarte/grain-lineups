import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import * as Q from "./queries.ts";
import { congestion, weeklyFlows } from "./history.ts";
import { generateWeeklyNote, latestNote } from "./note.ts";
import { type Env, runAdapters } from "./ingest.ts";
import { clearApiCache } from "./api.ts";
import { log } from "./log.ts";
import type { Adapter } from "./core.ts";

const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD");
// Caps on every free-text input: long LIKE patterns make SQLite fail, and each array item is a D1 bind parameter (100 max per query).
const str = () => z.string().max(100);
const list = () => z.array(str()).max(10);
const SOURCES = "nabsa (daily agency line-up), antares (second agency, via Williams), magyp (government 15-day list)";
const COMMODITY = "Canonical code or plain name: wheat, corn, soybeans, soybean_meal, soybean_oil, soy_hulls, sunflower_oil, sunflower_meal, barley, malt, sorghum, rapeseed, byproducts…";

export interface ServerOptions {
  /** Lineups.Admin: also register the tools that write (ingest, weekly note). */
  admin?: boolean;
  /** "nabsa,magyp" -> the adapters this Worker may run. */
  adapters?: (ids: string) => Adapter[];
  reqId?: string;
}

export function createServer(env: Env, opts: ServerOptions = {}) {
  const db = env.DB;
  const server = new McpServer({ name: "grain-lineups", version: "0.1.0" });
  // Every tool call logs its name, latency and outcome (never its arguments).
  const register = server.registerTool.bind(server);
  server.registerTool = ((name: string, def: unknown, fn: (...a: unknown[]) => Promise<unknown>) => register(name, def as any, async (...a: unknown[]) => {
    const t0 = Date.now();
    let result = "error";
    try {
      const r = (await fn(...a)) as { isError?: boolean };
      result = r?.isError ? "error" : "ok";
      return r as any;
    } finally {
      log({ event: "tool", req_id: opts.reqId, tool: name, ms: Date.now() - t0, outcome: result, admin: !!opts.admin });
    }
  })) as typeof server.registerTool;

  server.registerTool("list_reports", {
    description: `Stored report versions (newest first). Each publication of a line-up is an immutable version. Sources: ${SOURCES}.`,
    inputSchema: z.object({ source: str().optional(), limit: z.number().int().min(1).max(100).optional() }),
  }, async ({ source, limit }) => json(await Q.listReports(db, source, limit)));

  server.registerTool("search_lineup", {
    description: "Vessel line-up rows from the latest report of each source (or the latest on/before as_of). Filter by port, commodity, vessel, destination, status (expected|arrived|berthed) and ETA window.",
    inputSchema: z.object({
      port: str().optional().describe("e.g. SAN LORENZO, ROSARIO, BAHIA BLANCA, NECOCHEA"),
      commodity: str().optional().describe(COMMODITY),
      vessel: str().optional(),
      destination: str().optional().describe("Country, e.g. VIETNAM"),
      status: z.enum(["expected", "arrived", "berthed", "unknown"]).optional(),
      eta_from: date.optional(), eta_to: date.optional(),
      sources: list().optional().describe("Default: nabsa + antares"),
      as_of: date.optional(),
      limit: z.number().int().min(1).max(500).optional(),
    }),
  }, async (a) => json(await Q.searchLineup(db, a)));

  server.registerTool("changes_since_last_report", {
    description: "What changed between two versions of a source's line-up: new vessels, vessels gone (likely sailed if they were alongside), and ETA/ETB/ETF, tonnage, terminal, status or destination changes. Each entry is a position (one vessel loading one commodity at one port); summary.*_vessels count vessels. Defaults to the latest NABSA report vs the one before it. 'Gran Rosario' = ports SAN LORENZO and ROSARIO.",
    inputSchema: z.object({
      source: str().optional().describe("Default nabsa"),
      ports: list().optional().describe("Only these ports, e.g. [\"SAN LORENZO\", \"ROSARIO\"] for Gran Rosario"),
      to_report_id: str().optional(), from_report_id: str().optional(),
    }),
  }, async ({ source, ports, to_report_id, from_report_id }) => json(await Q.changesSinceLast(db, source, to_report_id, from_report_id, ports?.map((p) => p.toUpperCase()))));

  server.registerTool("totals", {
    description: "Tonnage and vessel counts in a line-up grouped by commodity, destination, port, charterer, terminal or status (optionally a second level). Grains and oilseed products only unless grains_only=false.",
    inputSchema: z.object({
      group_by: z.enum(["commodity", "destination", "port", "charterer", "terminal", "status"]),
      then_by: z.enum(["commodity", "destination", "port", "charterer", "terminal", "status"]).optional(),
      source: str().optional().describe("Default nabsa"),
      as_of: date.optional(), port: str().optional(), commodity: str().optional().describe(COMMODITY),
      operation: z.enum(["load", "discharge"]).optional(), grains_only: z.boolean().optional(),
    }),
  }, async (a) => json(await Q.totals(db, a)));

  server.registerTool("source_discrepancies", {
    description: "Compare two independent agencies' line-ups for the same vessel+commodity+port: tonnage, ETA, terminal and destination disagreements, plus grain vessels only one agency lists at ports both cover. Default nabsa vs antares.",
    inputSchema: z.object({
      source_a: str().optional(), source_b: str().optional(), as_of: date.optional(), port: str().optional(),
      min_tons_diff: z.number().min(0).max(1e6).optional().describe("Default 2000 t"), min_eta_days: z.number().min(0).max(365).optional().describe("Default 2"),
    }),
  }, async (a) => json(await Q.discrepancies(db, a)));

  server.registerTool("vessel_history", {
    description: "Every appearance of a vessel across all stored reports and sources (ports, terminals, cargo, ETA drift).",
    inputSchema: z.object({ vessel: str().describe("Vessel name, or a 7-digit IMO if it is in the vessels registry") }),
  }, async ({ vessel }) => json(await Q.vesselHistory(db, vessel)));

  server.registerTool("reconcile_with_magyp", {
    description: "Per-port, per-commodity tonnage MAGyP says will load in the next 15 days vs the vessel-level NABSA line-up for the same window.",
    inputSchema: z.object({ as_of: date.optional() }),
  }, async ({ as_of }) => json(await Q.reconcileWithMagyp(db, as_of)));

  const ports = list().optional().describe("Default [\"SAN LORENZO\", \"ROSARIO\"] (Gran Rosario). Others: BAHIA BLANCA, NECOCHEA, …");
  const up = (p?: string[]) => p?.map((x) => x.toUpperCase());

  server.registerTool("lineup_window", {
    description: "Which vessels load a commodity in the next N days (e.g. soybean meal, next 7 days): alongside + at anchorage + ETA within N days of the latest NABSA report. compare_to=previous_week adds the same window from the report a week earlier. ETAs refer to different points (eta_ref: recalada = pilot station, roads, port), so an ETA is not a berthing date.",
    inputSchema: z.object({ commodity: str().optional().describe(COMMODITY), days: z.number().int().min(1).max(45).optional().describe("Default 7"), ports, as_of: date.optional(), compare_to: z.enum(["previous_week"]).optional() }),
  }, async (a) => json(await Q.lineupWindow(db, { ...a, ports: up(a.ports) ?? ["SAN LORENZO", "ROSARIO"] })));

  server.registerTool("weekly_flows", {
    description: "Tonnes sailed per week (Monday weeks) by terminal, commodity, shipper (charterer), destination or port, with week-on-week change and MAGyP's own 'loaded' figure per week as an independent check. Sailed = a position that left the NABSA line-up while alongside. History only covers the reports stored (see coverage).",
    inputSchema: z.object({ group_by: z.enum(["terminal", "commodity", "charterer", "destination", "port"]).optional(), ports, commodity: str().optional().describe(COMMODITY), weeks: z.number().int().min(1).max(52).optional(), grains_only: z.boolean().optional() }),
  }, async (a) => json(await weeklyFlows(db, { ...a, ports: up(a.ports) })));

  server.registerTool("congestion", {
    description: "Congestion per terminal: vessels waiting at anchorage and for how long, days of line-up (tonnes due within 7 days ÷ MAGyP's daily loading pace last week), observed waits arrival→berth, and ETA reliability (mean slip of ETAs per terminal). Use for demurrage risk. Signals need several stored reports; coverage says how many.",
    inputSchema: z.object({ ports }),
  }, async ({ ports: p }) => json(await congestion(db, { ports: up(p) })));

  server.registerTool("shippers", {
    description: "Who is shipping: tonnes sailed per week by shipper (charterer as published by NABSA), plus what each shipper has in the current line-up and to which destinations. Charterer is often blank for some terminals (shown as UNKNOWN).",
    inputSchema: z.object({ ports, commodity: str().optional().describe(COMMODITY) }),
  }, async (a) => {
    const p = up(a.ports) ?? ["SAN LORENZO", "ROSARIO"];
    const queued = await Promise.all(p.map((port) => Q.totals(db, { group_by: "charterer", then_by: "destination", port, commodity: a.commodity, operation: "load" })));
    return json({ sailed: await weeklyFlows(db, { group_by: "charterer", ports: p, commodity: a.commodity }), in_lineup: p.map((port, i) => ({ port, ...queued[i] })) });
  });

  server.registerTool("nabsa_vs_magyp", {
    description: "Vessel-level cross-check: MAGyP's 15-day loading list vs the NABSA line-up. Vessels only one source lists, tonnage differences and terminal disagreements. MAGyP groups meals, oils and hulls as byproducts and compiles from agency data (not fully independent). For port totals use reconcile_with_magyp.",
    inputSchema: z.object({ as_of: date.optional(), ports, min_tons_diff: z.number().min(0).max(1e6).optional().describe("Default 2000 t") }),
  }, async (a) => json(await Q.nabsaVsMagyp(db, { ...a, ports: up(a.ports) })));

  server.registerTool("weekly_note", {
    description: "The latest weekly note on Gran Rosario, written by a model from a fact sheet. Every number carries a citation [F#] and was checked against the cited fact before the note was stored; the facts are returned too.",
    inputSchema: z.object({}),
  }, async () => json((await latestNote(db)) ?? { note: null, reason: "no note generated yet (written on Fridays by the cron)" }));

  if (opts.admin && opts.adapters) {
    const adapters = opts.adapters;
    server.registerTool("run_ingest", {
      description: "Admin. Fetch and store the latest publications now (default: the sources the cron runs). Idempotent: a publication already stored is reported as duplicate.",
      inputSchema: z.object({ sources: list().optional().describe("e.g. [\"nabsa\", \"magyp\"]") }),
    }, async ({ sources }) => {
      const r = await runAdapters(env, adapters(sources?.join(",") ?? env.ENABLED_SOURCES));
      clearApiCache();
      return json(r);
    });
    server.registerTool("generate_weekly_note", {
      description: "Admin. Write this week's note now (model + citation validator); stored only if every number checks out.",
      inputSchema: z.object({}),
    }, async () => {
      const r = await generateWeeklyNote(db, { apiKey: env.AI_GATEWAY_API_KEY, modelId: env.NOTE_MODEL });
      clearApiCache();
      return json(r);
    });
  }

  return server;
}
