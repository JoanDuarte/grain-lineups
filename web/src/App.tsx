import { useEffect, useState } from "react";
import { Download, FileText, Ship } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CargoBar } from "@/components/cargo";
import { api, csv, dm, dmy, t } from "@/format";
import { Changes, type ChangeKind } from "@/views/Changes";
import { Lineup } from "@/views/Lineup";
import { River } from "@/views/River";
import { Week } from "@/views/Week";
import { Note } from "@/views/Note";

const PORTS = [
  { id: "SAN LORENZO,ROSARIO", label: "San Lorenzo · Rosario" },
  { id: "BAHIA BLANCA", label: "Bahía Blanca" },
  { id: "NECOCHEA", label: "Necochea" },
];
const VIEWS = ["changes", "lineup", "river", "week", "note"] as const;
type View = (typeof VIEWS)[number];

const CHANGE_CHIPS: { kind: ChangeKind; label: string }[] = [
  { kind: "sailed", label: "sailed" }, { kind: "arrived", label: "arrived" }, { kind: "new", label: "new" },
  { kind: "eta", label: "ETA moved" }, { kind: "tonnage", label: "tonnage changed" }, { kind: "dropped", label: "dropped" },
];

function useQueryState(key: string, initial: string): [string, (v: string) => void] {
  const [v, setV] = useState(() => new URLSearchParams(location.search).get(key) ?? initial);
  return [v, (next) => {
    const q = new URLSearchParams(location.search);
    q.set(key, next);
    history.replaceState(null, "", `?${q}`);
    setV(next);
  }];
}

export function App() {
  const [ports, setPorts] = useQueryState("ports", PORTS[0].id);
  const [view, setView] = useQueryState("view", "changes");
  const [filter, setFilter] = useState<ChangeKind | null>(null);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null); setError(null); setFilter(null);
    api(`/api/today?ports=${encodeURIComponent(ports)}`).then(setData, (e) => setError(String(e)));
  }, [ports]);

  const title = PORTS.find((p) => p.id === ports)?.label ?? ports;
  const rep = data?.report;
  const download = () => {
    const url = URL.createObjectURL(new Blob([csv(data.rows)], { type: "text/csv" }));
    Object.assign(document.createElement("a"), { href: url, download: `lineup_${ports.replace(/[^A-Z]+/g, "-").toLowerCase()}_${rep.as_of}.csv` }).click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto max-w-[1280px] pb-8">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-4 md:px-10">
        <div className="flex items-center gap-2.5 text-base font-[650]"><Ship className="size-5 text-primary" strokeWidth={1.75} aria-hidden />Grain Line-ups</div>
        <Tabs value={ports} onValueChange={setPorts} className="max-w-full overflow-x-auto">
          <TabsList aria-label="Port">{PORTS.map((p) => <TabsTrigger key={p.id} value={p.id}>{p.label}</TabsTrigger>)}</TabsList>
        </Tabs>
        <div className="flex gap-2">
          <Button variant="outline" asChild disabled={!rep?.source_url}><a href={rep?.source_url ?? "#"} target="_blank" rel="noreferrer"><FileText />Open source PDF</a></Button>
          <Button onClick={download} disabled={!data?.rows?.length}><Download />Download CSV</Button>
        </div>
      </header>

      {error && <p className="px-4 py-6 text-destructive md:px-10">{error}</p>}
      {data?.rejected && (
        <p role="status" className="mx-4 mt-6 rounded-md border border-destructive/40 px-4 py-3 text-[13px] text-destructive md:mx-10">
          Latest NABSA report rejected as incomplete{data.rejected.as_of ? ` (line-up of ${dmy(data.rejected.as_of)})` : ""}: {data.rejected.reason}.
          {rep ? ` Showing the last good one, ${rep.label ?? ""} of ${dmy(rep.as_of)}.` : ""}
        </p>
      )}
      {data?.stale && (
        <p role="status" className="mx-4 mt-6 rounded-md border border-destructive/40 px-4 py-3 text-[13px] text-destructive md:mx-10">
          No new NABSA edition for {data.stale.missed_weekdays} weekdays. Showing {rep.label ?? "the last one"} of {dmy(rep.as_of)}; the line-up may have changed since.
        </p>
      )}
      {data && !rep && <p className="px-4 py-6 text-muted-foreground md:px-10">No NABSA report stored yet. Run the ingest (README, “Try it locally”).</p>}

      {rep && (
        <section className="mx-4 mt-6 grid grid-cols-1 gap-8 rounded-lg bg-river p-6 text-river-foreground md:mx-10 md:grid-cols-[1.1fr_1fr] md:p-9">
          <div className="flex min-w-0 flex-col gap-5">
            <div>
              <div className="text-[13px] opacity-80">Vessel line-up · grains &amp; oilseed products</div>
              <h1 className="mt-1.5 text-[34px] leading-[1.05] font-[650] tracking-[-0.02em] md:text-[44px]">{title}</h1>
              <div className="mt-2 text-[13px] opacity-80">NABSA {rep.label} · {dmy(rep.as_of)} · fetched {new Date(rep.fetched_at).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}{data.all ? "" : " · vessels loading"}</div>
            </div>
            <div className="flex flex-wrap gap-x-10 gap-y-4">
              {(["berthed", "arrived", "expected"] as const).map((s) => (
                <div key={s}>
                  <div className="text-[40px] leading-none font-semibold tracking-[-0.03em] md:text-[44px]">{data.stats[s].vessels}</div>
                  <div className="mt-1.5 text-[13px] font-medium">{s === "berthed" ? "Alongside" : s === "arrived" ? "Arrived" : "Expected"}</div>
                  <div className="num text-[13px] opacity-80">{t(data.stats[s].tons)} t</div>
                </div>
              ))}
            </div>
          </div>
          <div className="flex min-w-0 flex-col justify-center gap-3.5">
            {data.changes ? (
              <>
                <div className="text-[13px] opacity-80">Changes since {data.changes.from_report.label} · {dm(data.changes.from_report.as_of)}</div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {CHANGE_CHIPS.map((c) => (
                    <button key={c.kind} type="button" aria-pressed={filter === c.kind}
                      onClick={() => { setFilter(filter === c.kind ? null : c.kind); setView("changes"); }}
                      className="rounded-md border border-river-foreground/20 bg-river-foreground/8 px-3 py-2.5 text-left transition-colors hover:bg-river-foreground/15 aria-pressed:border-river-foreground/70">
                      <div className="num text-2xl font-semibold" style={{ color: `var(--band-${c.kind === "new" ? "new" : c.kind})` }}>{data.changes.counts[c.kind]}</div>
                      <div className="text-[13px] opacity-85">{c.label}</div>
                    </button>
                  ))}
                </div>
              </>
            ) : <div className="text-[13px] opacity-80">Only one report stored: changes appear after the next one.</div>}
            {data.cargo_mix.length > 0 && <CargoBar mix={data.cargo_mix} band />}
          </div>
        </section>
      )}

      {rep && (
        <Tabs value={view} onValueChange={(v) => setView(v as View)} className="px-4 pt-7 md:px-10">
          <TabsList aria-label="View" className="max-w-full overflow-x-auto">
            <TabsTrigger value="changes">What changed</TabsTrigger>
            <TabsTrigger value="lineup">Line-up</TabsTrigger>
            <TabsTrigger value="river">River</TabsTrigger>
            <TabsTrigger value="week">Week</TabsTrigger>
            <TabsTrigger value="note">Weekly note</TabsTrigger>
          </TabsList>
          <TabsContent value="changes" className="mt-5"><Changes changes={data.changes} filter={filter} onClear={() => setFilter(null)} /></TabsContent>
          <TabsContent value="lineup" className="mt-5"><Lineup rows={data.rows} magyp={data.magyp} /></TabsContent>
          <TabsContent value="river" className="mt-5"><River ports={ports} /></TabsContent>
          <TabsContent value="week" className="mt-5"><Week ports={ports} /></TabsContent>
          <TabsContent value="note" className="mt-5"><Note /></TabsContent>
        </Tabs>
      )}

      <footer className="mt-8 flex flex-wrap justify-between gap-2 px-4 text-[13px] text-muted-foreground md:px-10">
        <span>Line-up data: Agencia Marítima NABSA S.A.; MAGyP – Subsecretaría de Mercados Agropecuarios. Normalised by grain-lineups. No warranty; check with the agencies before operational use.</span>
        <span>MCP endpoint: <code className="num">/mcp</code></span>
      </footer>
    </div>
  );
}
