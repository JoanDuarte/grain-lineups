// Code graders of the weekly-note eval: everything that is exact. The expected answers come from evals/golden.json
// (scripts/build-golden.ts), which is computed from the circulars without the app's own queries.
import { type Fact, citedSentences, numbers, stated, validateNote } from "../src/note.ts";

type Count = { vessels: number; rows: number; tons: number };
export interface Expected {
  arrived: Count; alongside: Count; expected: Count;
  waiting: { vessels: number; rows: number };
  sailed_week: { week_start: string; tons: number; vessels: number } | null;
  sailed_previous_week: { week_start: string; tons: number; vs_previous_pct: number | null } | null;
  top_commodities: { name: string; tons: number; vessels: number }[];
  top_shippers: { name: string; tons: number }[];
}
export interface Check { name: string; pass: boolean; detail?: string }

// "Twelve vessels are waiting": a count of vessels in words is graded like one in digits. The app's validator reads
// digits only, so without this a row count written as a word would pass every code check. Up to ninety-nine.
const UNITS = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const WORDS = new RegExp(`\\b(?:(${TENS.join("|")})(?:[- ](${UNITS.slice(1, 10).join("|")}))?|(${UNITS.join("|")}))(?=\\s+(?:more\\s+|further\\s+|other\\s+)?vessels?\\b)`, "gi");
export const countsInDigits = (text: string) => text.replace(WORDS, (_, tens?: string, unit?: string, small?: string) =>
  String(small ? UNITS.indexOf(small.toLowerCase()) : (TENS.indexOf(tens!.toLowerCase()) + 2) * 10 + (unit ? UNITS.indexOf(unit.toLowerCase()) : 0)));

const dm = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`; // as numbers() writes a date
const COUNTS = { arrived: "arrived", alongside: "alongside", expected: "expected" } as const;

/** The fact keys the expected answer calls for, in the order the fact sheet lists them. */
export function expectedKeys(e: Expected): string[] {
  const w = e.sailed_week;
  return [
    ...(Object.keys(COUNTS) as (keyof typeof COUNTS)[]).filter((k) => e[k].vessels > 0),
    ...(w ? ["sailed_week", e.sailed_previous_week ? "sailed_previous_week" : "history", ...e.top_commodities.map(() => "sailed_commodity"), ...(e.top_shippers.length ? ["top_shippers"] : [])] : []),
    ...(e.waiting.vessels ? ["waiting"] : []),
  ];
}

/**
 * The numbers a fact must carry according to the expected answer, in the order the fact states them. For a fact the
 * expected answer does not cover (queues, MAGyP, destinations) it is the fact's own numbers.
 */
export function expectedNumbers(f: Fact, facts: Fact[], e: Expected): string[] {
  const own = numbers(f.text), n = (x: number) => String(Math.round(x));
  const w = e.sailed_week, p = e.sailed_previous_week;
  switch (f.key) {
    case "arrived": case "alongside": case "expected": return [n(e[f.key].vessels), n(e[f.key].tons)];
    case "waiting": return [n(e.waiting.vessels), ...own.slice(1)]; // the rest names the longest wait: not in the expected answer
    case "sailed_week": return w ? [dm(w.week_start), n(w.tons), n(w.vessels)] : own;
    // The fact says "up 14%" or "down 3%": the figure without its sign. The direction is a word, which the judge reads.
    case "sailed_previous_week": return p && w ? [dm(p.week_start), n(p.tons), dm(w.week_start), ...(p.vs_previous_pct ? [n(Math.abs(p.vs_previous_pct))] : [])] : own;
    case "sailed_commodity": { const c = e.top_commodities[facts.filter((x) => x.key === f.key).indexOf(f)]; return w && c ? [dm(w.week_start), n(c.tons), n(c.vessels)] : own; }
    case "top_shippers": return w ? [dm(w.week_start), ...e.top_shippers.map((s) => n(s.tons))] : own;
    default: return own;
  }
}

/**
 * Grades a note against the expected answer. Each check is one property:
 * - cited: every number is copied from a fact cited in its sentence (the app's own validator);
 * - figures: every number in a sentence is the expected figure of a fact that sentence cites. A sentence that cites
 *   two facts may swap their figures and still pass: which figure goes with which subject is for the judge;
 * - vessels_not_rows: where a vessel has two cargo rows, the note gives the count of vessels, not of rows;
 * - covers: the note reports the line-up and, when there is one, the week's sailings.
 */
export function gradeNote(body: string, facts: Fact[], e: Expected): Check[] {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const sentences = citedSentences(body).map((s) => ({ ...s, nums: stated(countsInDigits(s.text)), facts: s.cited.map((id) => byId.get(id)).filter((f) => !!f) }));
  const problems = validateNote(body, facts);
  const wrong: string[] = [], rows: string[] = [];
  for (const s of sentences) {
    const allowed = new Set(s.facts.flatMap((f) => expectedNumbers(f, facts, e)));
    for (const x of s.nums) if (!allowed.has(x)) wrong.push(`"${x}" in "${s.text.slice(0, 70)}"`);
    for (const k of ["arrived", "alongside", "expected", "waiting"] as const) {
      if (e[k].rows === e[k].vessels || !s.facts.some((f) => f.key === k)) continue;
      // Only when the row count is not a figure the sentence may state anyway ("13 vessels … 17 days", with 17 rows).
      if (s.nums.includes(String(e[k].rows)) && !allowed.has(String(e[k].rows))) rows.push(`${k}: ${e[k].rows} is the number of cargo rows, ${e[k].vessels} vessels`);
    }
  }
  const citedKeys = new Set(sentences.flatMap((s) => s.facts.map((f) => f.key)));
  const missing = [
    !["arrived", "alongside", "expected"].some((k) => citedKeys.has(k)) && "the line-up (arrived, alongside or expected)",
    // The week's total, cited to the week fact or, when one product was all that sailed, to that product's fact.
    e.sailed_week && !citedKeys.has("sailed_week") && !sentences.some((s) => s.facts.some((f) => f.key === "sailed_commodity") && s.nums.includes(String(Math.round(e.sailed_week!.tons)))) && "the week's sailings",
  ].filter(Boolean);
  return [
    { name: "cited", pass: !problems.length, detail: problems.slice(0, 3).join("; ") },
    { name: "figures", pass: !wrong.length, detail: wrong.slice(0, 3).join("; ") },
    { name: "vessels_not_rows", pass: !rows.length, detail: rows.join("; ") },
    { name: "covers", pass: !missing.length, detail: missing.length ? `does not report ${missing.join(" or ")}` : "" },
  ];
}
