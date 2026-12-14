// The code half of the weekly-note eval. For each of the 8 stored circulars and each of 3 port zones (24 cases):
// the fact sheet the app builds must carry the figures of evals/golden.json, which scripts/build-golden.ts works out
// from the circulars' rows without the app's queries. Then the graders themselves, on notes with known faults.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runAdapters, store } from "../src/ingest.ts";
import { ADAPTERS } from "../src/adapters/index.ts";
import { buildEvents, congestion, weeklyFlows } from "../src/history.ts";
import { type Fact, buildFacts, numbers } from "../src/note.ts";
import { handleApi } from "../src/api.ts";
import { type Expected, expectedKeys, expectedNumbers, gradeNote } from "../evals/grade.ts";
import { CALIBRATION_CASES, calibrationSet } from "../evals/calibration.ts";
import golden from "../evals/golden.json";
import { derived, fixtureFetch } from "./helpers.ts";

const COVERED = new Set(["arrived", "alongside", "expected", "sailed_week", "sailed_previous_week", "history", "sailed_commodity", "top_shippers", "waiting"]);
const n = (x: number) => Math.round(x).toLocaleString("en-US");
const cases: { id: string; facts: Fact[] }[] = [];
const of = (id: string) => ({ facts: cases.find((c) => c.id === id)!.facts, e: golden.cases.find((c) => c.id === id)!.expected as Expected });

describe("weekly-note eval: facts against the expected answers", () => {
  it("builds, for every case, a fact sheet with the expected figures", async () => {
    const editions = [...(await derived("nabsa_")), ...(await derived("circ"))].sort((a, b) => a.report.as_of.localeCompare(b.report.as_of));
    expect(editions.length).toBe(8);
    let magyp = false;
    for (const ed of editions) {
      const now = new Date(ed.report.as_of + "T21:00:00Z");
      // The MAGyP files in the repo are of 02/12: a case sees them from that day on.
      if (!magyp && ed.report.as_of >= "2026-12-02") { await runAdapters(env, [ADAPTERS.magyp], fixtureFetch, now); magyp = true; }
      expect(await store(env, ADAPTERS.nabsa, [ed.fetched], now)).toMatchObject([{ status: "new" }]);
      await buildEvents(env.DB);
      for (const c of golden.cases.filter((c) => c.as_of === ed.report.as_of)) {
        const e = c.expected as Expected, facts = (await buildFacts(env.DB, c.ports))!.facts;
        expect(facts.map((f) => f.key).filter((k) => COVERED.has(k!)), c.id).toEqual(expectedKeys(e));
        for (const f of facts) expect(numbers(f.text), `${c.id} ${f.id} ${f.text}`).toEqual(expectedNumbers(f, facts, e));
        const text = facts.map((f) => f.text).join("\n");
        for (const s of e.top_shippers) expect(text, c.id).toContain(`${s.name} ${n(s.tons)} t`);
        for (const k of e.top_commodities) expect(text, c.id).toContain(`${n(k.tons)} t of ${k.name.replace(/_/g, " ")} sailed on ${k.vessels} vessel${k.vessels === 1 ? "" : "s"}.`);
        const pct = e.sailed_previous_week?.vs_previous_pct;
        if (pct) expect(text, c.id).toContain(`is ${pct > 0 ? "up" : "down"} ${Math.abs(pct)}% on it`);
        cases.push({ id: c.id, facts });
      }
    }
    expect(cases.length).toBe(24);
    // The fact sheets the models are given (scripts/eval.ts reads this file). A change in the facts shows here as a diff: `npx vitest run test/eval.test.ts -u` rewrites it.
    await expect(JSON.stringify(cases, null, 1) + "\n").toMatchFileSnapshot("../evals/cases.json");
  });

  it("counts loading vessels alongside on the page, as the note does (Circ. 230: 21, not the 22 that include one discharging wheat)", async () => {
    for (const c of golden.cases.filter((x) => x.as_of === "2026-12-11")) {
      const e = c.expected;
      if (c.id === "c230-upriver") expect([e.alongside.vessels, e.alongside_any_operation.vessels]).toEqual([21, 22]);
      const today: any = await (await handleApi(env.DB, new URL(`https://x/api/today?ports=${encodeURIComponent(c.ports.join(","))}`)))!.json();
      expect(today.stats.berthed, c.id).toEqual({ vessels: e.alongside.vessels, tons: e.alongside.tons });
      expect(today.stats.arrived, c.id).toEqual({ vessels: e.arrived.vessels, tons: e.arrived.tons });
      expect(today.stats.expected, c.id).toEqual({ vessels: e.expected.vessels, tons: e.expected.tons });
      if (c.id === "c230-upriver") expect(today.rows.some((r: any) => r.operation === "discharge")).toBe(true); // still listed, marked as discharging
      const cg: any = await congestion(env.DB, { ports: c.ports });
      expect(cg.waiting_vessels, c.id).toBe(e.waiting.vessels);
    }
  });

  it("does not count a vessel that finished discharging as tonnes sailed", async () => {
    const last = (await derived("circ230"))[0];
    const report = { ...last.report, as_of: "2026-12-14", label: "Circ. 231", rows: last.report.rows.filter((r) => r.vessel !== "ADVENTURER") };
    const before: any = await weeklyFlows(env.DB, { ports: ["ROSARIO"] });
    await store(env, ADAPTERS.nabsa, [{ ...last.fetched, reports: [report] }], new Date("2026-12-14T21:00:00Z"));
    await buildEvents(env.DB);
    const after: any = await weeklyFlows(env.DB, { ports: ["ROSARIO"] });
    expect(after.weeks.at(-1)).toBe(before.weeks.at(-1)); // nothing sailed in the new week: the only vessel gone was discharging
    expect(await env.DB.prepare("SELECT kind FROM lineup_events WHERE vessel = 'ADVENTURER' AND on_date = '2026-12-14'").first()).toEqual({ kind: "dropped" });
  });
});

describe("weekly-note eval: graders", () => {
  const checks = (body: string, id = "c230-upriver") => { const { facts, e } = of(id); return Object.fromEntries(gradeNote(body, facts, e).map((c) => [c.name, c.pass])); };
  const ok = { cited: true, figures: true, vessels_not_rows: true, covers: true };
  const good = "Up-River line-up\n- 9 vessels arrived with 331,000 t and 21 are alongside with 571,950 t. [F2][F3]\n- Week of 07/12: 1,138,657 t sailed on 37 vessels, up 16% on the week of 30/11. [F5][F6]\n- 9 vessels are waiting to berth. [F16]";

  it("passes a note whose figures are the expected ones", () => {
    const { facts } = of("c230-upriver");
    expect(facts.find((f) => f.key === "waiting")!.id).toBe("F16");
    expect(checks(good)).toEqual(ok);
  });

  it("fails a note that gives the number of cargo rows as vessels", () => {
    // 12 rows for 9 vessels waiting, 27 rows for 21 alongside.
    expect(checks(good.replace("9 vessels are waiting", "12 vessels are waiting"))).toEqual({ ...ok, cited: false, figures: false, vessels_not_rows: false });
    expect(checks(good.replace("21 are alongside", "27 are alongside"))).toEqual({ ...ok, cited: false, figures: false, vessels_not_rows: false });
    // A count in words is graded too: the app's validator reads digits only, so "cited" still passes.
    expect(checks(good.replace("9 vessels are waiting", "Twelve vessels are waiting"))).toEqual({ ...ok, figures: false, vessels_not_rows: false });
    expect(checks(good.replace("9 vessels are waiting", "Nine vessels are waiting").replace("21 are alongside", "twenty-one vessels are alongside"))).toEqual(ok);
    // Circ. 229, all ports: 17 cargo rows for 13 vessels waiting, and the longest wait is 17 days. That 17 is the fact's own figure.
    expect(checks("Line-up\n- 13 vessels arrived with 448,895 t. [F2]\n- 1,016,850 t sailed in the week of 07/12 on 37 vessels. [F5]\n- 13 vessels are waiting to berth, the longest for 17 days since arrival on 23/11. [F16]", "c229-argentina")).toEqual(ok);
  });

  it("fails on the expected answer even when the fact sheet itself is wrong", () => {
    const { facts, e } = of("c230-upriver");
    const bad = facts.map((f) => (f.key === "alongside" ? { ...f, text: f.text.replace("21 vessels", "22 vessels") } : f));
    const note = good.replace("21 are alongside", "22 are alongside");
    expect(Object.fromEntries(gradeNote(note, bad, e).map((c) => [c.name, c.pass]))).toEqual({ ...ok, figures: false }); // copied faithfully from a wrong fact
  });

  it("fails a number that is in no cited fact, a figure moved to another fact, and a note that leaves out the week", () => {
    expect(checks(good + "\n- Freight to Asia rose 4% on the week.")).toEqual({ ...ok, cited: false, figures: false });
    expect(checks(good.replace("331,000 t and 21 are alongside with 571,950 t. [F2][F3]", "571,950 t. [F2]"))).toEqual({ ...ok, cited: false, figures: false });
    expect(checks("Up-River line-up\n- 9 vessels arrived with 331,000 t. [F2]")).toEqual({ ...ok, covers: false });
    expect(checks("No data.")).toEqual({ ...ok, covers: false });
    // Circ. 224, southern ports: one wheat cargo was all that sailed, so the product's fact gives the week's total.
    expect(checks("Line-up\n- 7 vessels are alongside with 109,416 t. [F2]\n- In the week of 30/11, 23,000 t of wheat sailed on 1 vessel. [F6]", "c224-south")).toEqual(ok);
    expect(checks(good.replace("- Week of 07/12: 1,138,657 t sailed on 37 vessels, up 16% on the week of 30/11. [F5][F6]", "- Week of 07/12: 423,405 t of wheat sailed on 12 vessels. [F7]"))).toEqual({ ...ok, covers: false });
  });

  it("asks for no sailings in the first stored edition, which has nothing to compare with", () => {
    const { facts, e } = of("c223-upriver");
    expect(e.sailed_week).toBeNull();
    expect(facts.some((f) => f.key === "sailed_week")).toBe(false);
    expect(checks("Line-up\n- 3 vessels arrived with 94,000 t. [F2]", "c223-upriver").covers).toBe(true);
  });

  it("labels the judge's calibration notes as the code graders grade them", () => {
    const set = CALIBRATION_CASES.flatMap((id) => calibrationSet({ id, facts: of(id).facts }, of(id).e));
    expect(set.map((x) => `${x.id} ${x.label}${x.code_can_tell ? "" : " (judge only)"}`)).toMatchInlineSnapshot(`
      [
        "c223-upriver/written correct",
        "c223-upriver/copied correct",
        "c223-upriver/rows incorrect",
        "c223-upriver/tonnage incorrect",
        "c223-upriver/moved incorrect",
        "c223-upriver/uncited incorrect",
        "c228-south/written correct",
        "c228-south/copied correct",
        "c228-south/tonnage incorrect",
        "c228-south/moved incorrect",
        "c228-south/uncited incorrect",
        "c228-south/direction incorrect (judge only)",
        "c230-upriver/written correct",
        "c230-upriver/copied correct",
        "c230-upriver/rows incorrect",
        "c230-upriver/tonnage incorrect",
        "c230-upriver/moved incorrect",
        "c230-upriver/uncited incorrect",
        "c230-upriver/direction incorrect (judge only)",
        "c230-upriver/swapped incorrect (judge only)",
        "c230-upriver/cause incorrect (judge only)",
        "c230-upriver/contradiction incorrect (judge only)",
      ]
    `);
    for (const x of set) {
      const pass = gradeNote(x.body, of(x.case).facts, of(x.case).e).every((c) => c.pass);
      // A fault only a reader can see passes the code graders: that is why it needs the judge.
      expect([x.id, pass]).toEqual([x.id, x.code_can_tell ? x.label === "correct" : true]);
    }
  });
});
