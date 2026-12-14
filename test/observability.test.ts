// Structured logs (src/log.ts): one JSON line per API/MCP/OAuth request and per MCP tool call, with nothing sensitive.
import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { makeApp } from "../src/index.ts";
import cronWorker from "../src/cron.ts";
import { cronSummary, outcome } from "../src/log.ts";

async function run(req: Request) {
  const lines: any[] = [];
  vi.spyOn(console, "log").mockImplementation((s: string) => void lines.push(JSON.parse(s)));
  const ctx = createExecutionContext();
  const res = await makeApp({}).fetch(req as any, env as any, ctx);
  await res.text();
  await waitOnExecutionContext(ctx);
  return { res, lines };
}

describe("observability: structured logs", () => {
  afterEach(() => vi.restoreAllMocks());

  it("logs request id, route, status, latency and outcome, and returns the id to the client", async () => {
    const { res, lines } = await run(new Request("http://localhost/api/reports?source=secret-looking-query", { headers: { "cf-connecting-ip": "198.51.100.7", "cf-ray": "ray-123" } }));
    expect(res.headers.get("x-request-id")).toBe("ray-123");
    expect(lines).toEqual([{ event: "request", req_id: "ray-123", method: "GET", route: "/api/reports", status: 200, ms: expect.any(Number), outcome: "ok" }]);
    expect(JSON.stringify(lines)).not.toMatch(/secret-looking-query|198\.51\.100\.7/);
  });

  it("logs each MCP tool call by name, and never the token or the arguments", async () => {
    const { lines } = await run(new Request("http://localhost/mcp", {
      method: "POST",
      headers: { host: "localhost", authorization: "Bearer test-mcp-token", "content-type": "application/json", accept: "application/json, text/event-stream", "cf-connecting-ip": "198.51.100.8" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "vessel_history", arguments: { vessel: "PRIVATE VESSEL NAME" } } }),
    }));
    const tool = lines.find((l) => l.event === "tool");
    const req = lines.find((l) => l.event === "request");
    expect(tool).toMatchObject({ tool: "vessel_history", outcome: "ok", admin: true, ms: expect.any(Number) });
    expect(tool.req_id).toBe(req.req_id);
    expect(req).toMatchObject({ route: "/mcp", status: 200, outcome: "ok" });
    expect(JSON.stringify(lines)).not.toMatch(/test-mcp-token|PRIVATE VESSEL NAME/);
  });

  it("keeps OAuth codes out of the logs and marks refusals as denied", async () => {
    const { lines } = await run(new Request("http://localhost/mcp", { method: "POST", headers: { authorization: "Bearer wrong" }, body: "{}" }));
    expect(lines[0]).toMatchObject({ route: "/mcp", status: 401, outcome: "denied" });
    const cb = await run(new Request("http://localhost/callback?code=SECRET_CODE&state=SECRET_STATE"));
    expect(JSON.stringify(cb.lines)).not.toMatch(/SECRET_/);
  });

  it("logs an exception with its request id and answers a bare 500", async () => {
    const broken = { prepare() { throw new Error("D1_ERROR: boom"); } } as unknown as D1Database;
    const lines: any[] = [];
    vi.spyOn(console, "log").mockImplementation((s: string) => void lines.push(JSON.parse(s)));
    const res = await makeApp({}).fetch(new Request("http://x/api/today?ports=QQ") as any, { ...env, DB: broken } as any, createExecutionContext());
    expect(res.status).toBe(500);
    expect(lines.map((l) => l.event)).toEqual(["exception", "request"]);
    expect(lines[0].error).toMatch(/D1_ERROR: boom/);
    expect(lines[1]).toMatchObject({ status: 500, outcome: "error", req_id: lines[0].req_id });
  });

  it("outcome buckets", () => {
    expect([200, 302, 400, 401, 403, 404, 429, 500, 503].map(outcome)).toEqual(["ok", "ok", "client_error", "denied", "denied", "client_error", "rate_limited", "error", "error"]);
  });

  it("cron summary counts new, duplicate, rejected and failed, and flags the run when anything was refused", () => {
    expect(cronSummary([{ status: "new" }, { status: "duplicate" }, { status: "duplicate" }])).toEqual({ new: 1, duplicate: 2, rejected: 0, failed: 0, outcome: "ok" });
    expect(cronSummary([{ status: "new" }, { error: "rejected: only 9 rows vs 292 in the previous report" }, { error: "fetch failed: 503" }])).toMatchObject({ rejected: 1, failed: 1, outcome: "error" });
  });

  it("the cron schedule names its weekdays: Cloudflare counts 1 = Sunday, so \"1-5\" skips every Friday", () => {
    expect(env.CRON_TRIGGERS).toEqual(["0 21 * * mon-fri"]);
    for (const cron of env.CRON_TRIGGERS) expect(cron.split(/\s+/)[4]).not.toMatch(/\d/);
  });

  it("the private cron Worker answers 404 to HTTP requests", async () => {
    const res = await cronWorker.fetch();
    expect(res.status).toBe(404);
  });
});
