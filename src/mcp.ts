import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import * as Q from "./queries.ts";

const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD");
const SOURCES = "nabsa (daily agency line-up), antares (second agency, via Williams), magyp (government 15-day list)";
const COMMODITY = "Canonical code or plain name: wheat, corn, soybeans, soybean_meal, soybean_oil, soy_hulls, sunflower_oil, sunflower_meal, barley, malt, sorghum, rapeseed, byproducts…";

export function createServer(db: D1Database) {
  const server = new McpServer({ name: "grain-lineups", version: "0.1.0" });

  server.registerTool("list_reports", {
    description: `Stored report versions (newest first). Each publication of a line-up is an immutable version. Sources: ${SOURCES}.`,
    inputSchema: z.object({ source: z.string().optional(), limit: z.number().int().max(100).optional() }),
  }, async ({ source, limit }) => json(await Q.listReports(db, source, limit)));

  server.registerTool("search_lineup", {
    description: "Vessel line-up rows from the latest report of each source (or the latest on/before as_of). Filter by port, commodity, vessel, destination, status (expected|arrived|berthed) and ETA window.",
    inputSchema: z.object({
      port: z.string().optional().describe("e.g. SAN LORENZO, ROSARIO, BAHIA BLANCA, NECOCHEA"),
      commodity: z.string().optional().describe(COMMODITY),
      vessel: z.string().optional(),
      destination: z.string().optional().describe("Country, e.g. VIETNAM"),
      status: z.enum(["expected", "arrived", "berthed", "unknown"]).optional(),
      eta_from: date.optional(), eta_to: date.optional(),
      sources: z.array(z.string()).optional().describe("Default: nabsa + antares"),
      as_of: date.optional(),
      limit: z.number().int().max(500).optional(),
    }),
  }, async (a) => json(await Q.searchLineup(db, a)));

  server.registerTool("changes_since_last_report", {
    description: "What changed between two versions of a source's line-up: new vessels, vessels gone (likely sailed if they were alongside), and ETA/ETB/ETF, tonnage, terminal, status or destination changes. Defaults to the latest NABSA report vs the one before it. 'Gran Rosario' = ports SAN LORENZO and ROSARIO.",
    inputSchema: z.object({
      source: z.string().optional().describe("Default nabsa"),
      ports: z.array(z.string()).optional().describe("Only these ports, e.g. [\"SAN LORENZO\", \"ROSARIO\"] for Gran Rosario"),
      to_report_id: z.string().optional(), from_report_id: z.string().optional(),
    }),
  }, async ({ source, ports, to_report_id, from_report_id }) => json(await Q.changesSinceLast(db, source, to_report_id, from_report_id, ports?.map((p) => p.toUpperCase()))));

  server.registerTool("totals", {
    description: "Tonnage and vessel counts in a line-up grouped by commodity, destination, port, charterer, terminal or status (optionally a second level). Grains and oilseed products only unless grains_only=false.",
    inputSchema: z.object({
      group_by: z.enum(["commodity", "destination", "port", "charterer", "terminal", "status"]),
      then_by: z.enum(["commodity", "destination", "port", "charterer", "terminal", "status"]).optional(),
      source: z.string().optional().describe("Default nabsa"),
      as_of: date.optional(), port: z.string().optional(), commodity: z.string().optional().describe(COMMODITY),
      operation: z.enum(["load", "discharge"]).optional(), grains_only: z.boolean().optional(),
    }),
  }, async (a) => json(await Q.totals(db, a)));

  server.registerTool("source_discrepancies", {
    description: "Compare two independent agencies' line-ups for the same vessel+commodity+port: tonnage, ETA, terminal and destination disagreements, plus grain vessels only one agency lists at ports both cover. Default nabsa vs antares.",
    inputSchema: z.object({
      source_a: z.string().optional(), source_b: z.string().optional(), as_of: date.optional(), port: z.string().optional(),
      min_tons_diff: z.number().optional().describe("Default 2000 t"), min_eta_days: z.number().optional().describe("Default 2"),
    }),
  }, async (a) => json(await Q.discrepancies(db, a)));

  server.registerTool("vessel_history", {
    description: "Every appearance of a vessel across all stored reports and sources (ports, terminals, cargo, ETA drift).",
    inputSchema: z.object({ vessel: z.string().describe("Vessel name, or a 7-digit IMO if it is in the vessels registry") }),
  }, async ({ vessel }) => json(await Q.vesselHistory(db, vessel)));

  server.registerTool("reconcile_with_magyp", {
    description: "Per-port, per-commodity tonnage MAGyP says will load in the next 15 days vs the vessel-level NABSA line-up for the same window.",
    inputSchema: z.object({ as_of: date.optional() }),
  }, async ({ as_of }) => json(await Q.reconcileWithMagyp(db, as_of)));

  return server;
}
