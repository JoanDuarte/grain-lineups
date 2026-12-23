import { env } from "cloudflare:workers";
import type { FetchFn, Fetched, ParsedReport } from "../src/core.ts";

// The raw NABSA editions in fixtures/raw/ are named by line-up date; the site serves them as update/prior1..4.
const NABSA_EDITIONS: Record<string, string> = {
  vessel_update: "2026-12-04", vessel_prior1: "2026-12-03", vessel_prior2: "2026-12-02", vessel_prior3: "2026-12-01", vessel_prior4: "2026-11-30",
};

/** Map the real source URLs to downloaded fixture files (served from disk by the FIXTURES binding). */
export const fixtureFetch: FetchFn = async (url) => {
  const u = decodeURIComponent(url);
  const last = u.split("/").pop()!;
  const name =
    u.includes("nabsa.com.ar/assets/") ? `nabsa_${NABSA_EDITIONS[last.replace(".pdf", "")]}.pdf`
    : u.includes("/files/vapores/") ? "williams_vapores_" + last
    : u.includes("Próximos 15 Días.php") ? "magyp_15dias.html"
    : u.endsWith("volumen_a_embarcar_15_dias.xlsx") ? "magyp_15dias.xlsx"
    : u.endsWith("buques_cargados_y_anunciados.xlsx") ? "magyp_cargados_anunciados.xlsx"
    : null;
  if (!name || !env.FIXTURE_NAMES.includes(name)) return new Response("not found", { status: 404 });
  return env.FIXTURES.fetch("http://fixtures/" + name);
};

export const fixture = async (name: string) => new Uint8Array(await (await env.FIXTURES.fetch("http://fixtures/" + name)).arrayBuffer());
export const hasFixture = (name: string) => env.FIXTURE_NAMES.includes(name);

/** Committed parsed snapshots (fixtures/derived/<prefix>*.json), shaped like an adapter's output. */
export async function derived(prefix: string): Promise<{ fetched: Fetched; report: ParsedReport; rawName: string }[]> {
  const names = env.FIXTURE_NAMES.filter((n) => n.startsWith(prefix) && n.endsWith(".json")).sort();
  return Promise.all(names.map(async (n) => {
    const text = await (await env.FIXTURES.fetch("http://fixtures/" + n)).text();
    const { file, report } = JSON.parse(text);
    const fetched = { file: { url: `fixture:${file.name}`, bytes: new TextEncoder().encode(text), contentType: "application/json", ext: "json" }, reports: [report] };
    return { fetched, report, rawName: file.name };
  }));
}

export { makeNabsaPdf } from "./shared.ts";
