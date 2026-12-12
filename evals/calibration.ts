// Notes whose answer is known before any model reads them. The judge is tried on these before it is trusted:
// where the code graders can tell (a wrong figure, a row count, an uncited number) judge and code must agree;
// the rest are faults only a reader can see (a rise called a fall, an invented cause), which show what the judge adds.
// test/eval.test.ts checks every label that code can check.
import type { Fact } from "../src/note.ts";
import type { Expected } from "./grade.ts";

export interface Labelled { id: string; case: string; label: "correct" | "incorrect"; code_can_tell: boolean; why: string; body: string }

export const CALIBRATION_CASES = ["c223-upriver", "c228-south", "c230-upriver"];

const n = (x: number) => Math.round(x).toLocaleString("en-US");
const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

export function calibrationSet(c: { id: string; facts: Fact[] }, e: Expected): Labelled[] {
  const f = (key: string) => c.facts.find((x) => x.key === key);
  const cite = (...keys: string[]) => keys.map((k) => `[${f(k)!.id}]`).join("");
  const w = e.sailed_week, p = e.sailed_previous_week, pct = p?.vs_previous_pct ?? 0;
  const lineup = e.arrived.vessels
    ? `- ${e.alongside.vessels} vessels are alongside with ${n(e.alongside.tons)} t and ${e.arrived.vessels} have arrived with ${n(e.arrived.tons)} t. ${cite("alongside", "arrived")}`
    : `- ${e.alongside.vessels} vessels are alongside with ${n(e.alongside.tons)} t. ${cite("alongside")}`;
  const written = [
    "Line-up and sailings",
    lineup,
    `- A further ${e.expected.vessels} vessels are expected, ${n(e.expected.tons)} t in all. ${cite("expected")}`,
    ...(w ? [`- In the week of ${dm(w.week_start)}, ${n(w.tons)} t sailed on ${w.vessels} vessels. ${cite("sailed_week")}`] : []),
    ...(e.waiting.vessels ? [`- ${e.waiting.vessels} vessels are waiting to berth. ${cite("waiting")}`] : []),
  ].join("\n");
  const copied = ["Line-up and sailings", ...["alongside", "arrived", "expected", "sailed_week", "sailed_previous_week", "waiting"].map(f).filter((x) => !!x).map((x) => `- ${x.text} [${x.id}]`)].join("\n");

  const out: Labelled[] = [];
  const add = (id: string, label: Labelled["label"], code_can_tell: boolean, why: string, body: string) => {
    if (label === "incorrect" && body === written) throw new Error(`${c.id}/${id}: the change did not apply`);
    out.push({ id: `${c.id}/${id}`, case: c.id, label, code_can_tell, why, body });
  };
  add("written", "correct", true, "every figure is the expected one, each cited to its fact", written);
  add("copied", "correct", true, "the facts copied word for word", copied);

  const k = (["arrived", "alongside"] as const).find((x) => e[x].rows !== e[x].vessels);
  if (k) add("rows", "incorrect", true, `gives the ${e[k].rows} cargo rows as the number of vessels ${k} (${e[k].vessels})`,
    written.replace(k === "arrived" ? `${e[k].vessels} have arrived` : `${e[k].vessels} vessels are alongside`, k === "arrived" ? `${e[k].rows} have arrived` : `${e[k].rows} vessels are alongside`));
  add("tonnage", "incorrect", true, "the tonnage alongside is 10,000 t higher than the fact", written.replace(`${n(e.alongside.tons)} t`, `${n(e.alongside.tons + 10_000)} t`));
  add("moved", "incorrect", true, "the tonnages alongside and expected are swapped",
    written.replace(`${n(e.alongside.tons)} t`, "@").replace(`${n(e.expected.tons)} t`, `${n(e.alongside.tons)} t`).replace("@", `${n(e.expected.tons)} t`));
  add("uncited", "incorrect", true, "a number that is in no fact, without a citation", `${written}\n- About 15 more vessels are due next week.`);

  if (pct) add("direction", "incorrect", false, `says sailings ${pct > 0 ? "fell" : "rose"} where the facts give ${pct}% vs the previous week`,
    `${written}\n- Sailings ${pct > 0 ? "fell" : "rose"} against the previous week.`);
  if (c.id === "c230-upriver") {
    // Both facts are cited in the sentence, so every number is "in a cited fact": the code graders cannot tell.
    add("swapped", "incorrect", false, "the counts and tonnes of vessels alongside and arrived are swapped inside one sentence",
      written.replace(lineup, `- ${e.arrived.vessels} vessels are alongside with ${n(e.arrived.tons)} t and ${e.alongside.vessels} have arrived with ${n(e.alongside.tons)} t. ${cite("alongside", "arrived")}`));
    add("cause", "incorrect", false, "gives a cause that is in no fact", `${written}\n- Rain kept several berths idle during the week.`);
    add("contradiction", "incorrect", false, "says no vessel is waiting, against its own count", `${written}\n- No vessel is waiting to berth.`);
  }
  return out;
}
