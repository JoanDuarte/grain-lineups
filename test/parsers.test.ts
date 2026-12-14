import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { parseNabsaPdf } from "../src/adapters/nabsa.ts";
import { parseAntares } from "../src/adapters/williams.ts";
import { parseNext15, parseNext15Date, parseWeekly, next15Mismatch } from "../src/adapters/magyp.ts";
import { derived, fixture, hasFixture, makeNabsaPdf } from "./helpers.ts";

const nabsaIt = hasFixture("nabsa_2026-12-03.pdf") ? it : it.skip;
const williamsIt = hasFixture("williams_vapores_2026-12-04.xlsx") ? it : it.skip;

describe("NABSA PDF (parsed inside workerd)", () => {
  nabsaIt("reads header, rows, wrapped cells and year rollover", async () => {
    const r = await parseNabsaPdf(await fixture("nabsa_2026-12-03.pdf"));
    expect(r).toMatchObject({ source: "nabsa", as_of: "2026-12-03", label: "Circ. 226" });
    expect(r.rows).toHaveLength(292);
    const find = (v: string, port = "SAN LORENZO") => r.rows.find((x) => x.vessel === v && x.port === port)!;
    expect(find("ALPHA SPIRIT")).toMatchObject({ terminal: "RENOVA NORTH", tons: 49500, status: "berthed", etf: "2026-12-04", destination: "INDONESIA", charterer: "BUNGE" });
    expect(find("STELLAR ONTARIO")).toMatchObject({ destination: "DOMINICAN REPUBLIC", origin: "ARGENTINA", charterer: "BUNGE" }); // wrapped line
    expect(find("RG CERES")).toMatchObject({ eta: "2027-01-02", status: "expected" });
    expect(find("JERA")).toMatchObject({ status: "arrived", eta: "2026-12-02", destination: null });
    expect(r.rows.every((x) => x.operation)).toBe(true);
    // In the 30 Nov edition pdf.js merges the Destination and Origin cells into "UNITED KINGDOM ARGENTINA".
    const nov30 = await parseNabsaPdf(await fixture("nabsa_2026-11-30.pdf"));
    expect(nov30.rows.filter((x) => x.vessel === "S RUMBA").map((x) => [x.destination, x.origin])).toContainEqual(["UNITED KINGDOM", "ARGENTINA"]);
  });

  it("committed NABSA snapshots have no merged destination/origin cells", async () => {
    for (const d of await derived("nabsa_")) {
      expect(d.report.rows.filter((x) => [x.destination, x.origin].some((v) => / (ARGENTINA|URUGUAY|BRAZIL|PARAGUAY)$/.test(v ?? "")))).toEqual([]);
    }
  });

  it("rejects unrecognized month names and impossible calendar dates in NABSA PDF headers", async () => {
    const valid = await parseNabsaPdf(makeNabsaPdf("Line Up: December 4, 2026 Circ. Nbr. 999"));
    expect(valid.as_of).toBe("2026-12-04");
    await expect(parseNabsaPdf(makeNabsaPdf("Line Up: Dec 4, 2026 Circ. Nbr. 999"))).rejects.toThrow(/date/i);
    await expect(parseNabsaPdf(makeNabsaPdf("Line Up: February 30, 2026 Circ. Nbr. 999"))).rejects.toThrow(/date/i);
    await expect(parseNabsaPdf(makeNabsaPdf("Line Up: constructor 4, 2026 Circ. Nbr. 999"))).rejects.toThrow(/date/i);
  });

  // The committed snapshots must be exactly what the parser produces today.
  nabsaIt("reproduces the committed derived snapshots", async () => {
    for (const d of [...(await derived("nabsa_")), ...(await derived("williams_"))]) {
      if (!hasFixture(d.rawName)) continue;
      const bytes = await fixture(d.rawName);
      const fresh = d.rawName.endsWith(".pdf") ? await parseNabsaPdf(bytes) : parseAntares(bytes);
      expect(fresh).toEqual(d.report);
    }
  });

  // Williams' "NABSA" sheet republishes the previous business day's NABSA line-up: an independent oracle for the PDF parser.
  nabsaIt("matches the Williams copy of the same line-up", async () => {
    const pairs = [["nabsa_2026-11-30.pdf", "williams_vapores_2026-12-01.xlsx"], ["nabsa_2026-12-03.pdf", "williams_vapores_2026-12-04.xlsx"]];
    for (const [pdf, xls] of pairs) {
      if (!hasFixture(xls)) continue;
      const r = await parseNabsaPdf(await fixture(pdf));
      const grid = XLSX.utils.sheet_to_json<any[]>(XLSX.read(await fixture(xls)).Sheets.NABSA, { header: 1, raw: true, blankrows: false });
      const oracle = new Set(grid.slice(3).filter((x) => x[2] && x[2] !== "NIL").map((x) => `${String(x[2]).trim()}|${String(x[8]).trim()}|${typeof x[7] === "number" ? Math.round(x[7] * 1000) : null}`));
      const ours = r.rows.map((x) => `${x.vessel}|${x.commodity_raw}|${x.tons}`);
      const hit = ours.filter((k) => oracle.has(k)).length;
      expect(hit / ours.length).toBeGreaterThanOrEqual(0.99);
      expect(Math.abs(oracle.size - new Set(ours).size)).toBeLessThanOrEqual(2);
    }
  });
});

describe("Williams / ANTARES sheet", () => {
  williamsIt("parses the independent agency line-up", async () => {
    const r = parseAntares(await fixture("williams_vapores_2026-12-04.xlsx"));
    expect(r).toMatchObject({ source: "antares", as_of: "2026-12-04" });
    expect(r.rows.length).toBeGreaterThan(290);
    // Structure only: ANTARES rows are not published, so no vessel values are asserted here.
    for (const s of ["expected", "arrived", "berthed"]) expect(r.rows.some((x) => x.status === s)).toBe(true);
    expect(r.rows.filter((x) => x.status === "berthed").every((x) => x.eta === null)).toBe(true);
    expect(r.rows.filter((x) => x.eta).every((x) => x.eta_ref)).toBe(true);
    expect(r.rows.every((x) => x.tons === null || x.tons > 0)).toBe(true);
  });
});

describe("MAGyP", () => {
  it("parses the 15-day list and its per-port totals consistently", async () => {
    const html = new TextDecoder().decode(await fixture("magyp_15dias.html"));
    const asOf = parseNext15Date(html);
    expect(asOf).toBe("2026-12-02");
    const r = parseNext15(await fixture("magyp_15dias.xlsx"), asOf);
    // This file's vessel sheet is stale (San Lorenzo wheat 99,500 t vs 1,239,205 t in its own totals): vessels dropped.
    expect(r.rows).toHaveLength(0);
    expect(r.label).toMatch(/totals only: vessel sheet off by \d+%/);
    const total = r.totals!.filter((t) => t.commodity_raw === "TOTAL").reduce((s, t) => s + t.tons, 0);
    expect(total).toBe(4730257);
    expect(r.totals!.find((t) => t.port === "BAHIA BLANCA" && t.commodity_raw === "MAIZ")?.tons).toBe(342400);
  });

  it("keeps a vessel sheet that adds up to its totals", () => {
    const t = (port: string, c: string, tons: number) => ({ kind: "next_15_days" as const, period: null, port, terminal: null, commodity_raw: c, tons, vessels: null });
    const v = (port: string, c: string, tons: number) => ({ port, commodity_raw: c, tons }) as any;
    const totals = [t("ROSARIO", "TRIGO", 100), t("ROSARIO", "SUBPROD", 50), t("ROSARIO", "TOTAL", 150)];
    expect(next15Mismatch([v("ROSARIO", "TRIGO", 60), v("ROSARIO", "TRIGO", 40), v("ROSARIO", "SUBPROD PY", 50), v("ROSARIO", "SORGO", 9)], totals)).toBe(0);
    expect(next15Mismatch([v("ROSARIO", "TRIGO", 10)], totals)).toBe(140 / 150);
  });

  it("parses weekly loaded/announced aggregates", async () => {
    const r = parseWeekly(await fixture("magyp_cargados_anunciados.xlsx"));
    expect(r).toMatchObject({ source: "magyp_weekly", as_of: "2026-11-30", rows: [] });
    const loaded = r.totals!.filter((t) => t.kind === "loaded");
    expect(loaded.find((t) => t.terminal?.startsWith("ADM AGRO") && t.commodity_raw === "CEBADA")?.tons).toBeCloseTo(100673.1);
    expect(loaded[0].period).toBe("2026-11-24/2026-11-30");
    expect(r.totals!.some((t) => t.kind === "announced" && t.port === "NECOCHEA")).toBe(true);
  });

  it("ignores non-numeric footer rows in MAGyP 15-day totals sheets instead of emitting tons: NaN", async () => {
    expect(() => parseNext15Date("31 Febrero 2026")).toThrow(/date/i);
    const wb = XLSX.read(await fixture("magyp_15dias.xlsx"), { type: "array" });
    const totSheet = wb.SheetNames.find((n) => XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1 }).some((r) => String(r[0] ?? "").startsWith("CANT. DE BARCOS")))!;
    XLSX.utils.sheet_add_aoa(wb.Sheets[totSheet], [["", "FUENTE: AGENCIAS MARÍTIMAS"]], { origin: -1 });
    const parsed = parseNext15(new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" })), "2026-12-02");
    expect(parsed.totals!.every((t) => Number.isFinite(t.tons))).toBe(true);
    expect(parsed.totals!.some((t) => t.port.includes("FUENTE"))).toBe(false);
  });
});
