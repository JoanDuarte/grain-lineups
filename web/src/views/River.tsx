import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { CargoBar } from "@/components/cargo";
import { api, dm, t } from "@/format";

/** Terminals in river order (downstream), grouped by town. A schematic, not a map: no coordinates or km marks. */
export function River({ ports }: { ports: string }) {
  const [d, setD] = useState<any>(null);
  useEffect(() => { setD(null); api(`/api/river?ports=${encodeURIComponent(ports)}`).then(setD); }, [ports]);
  if (!d) return <p className="text-muted-foreground">Loading…</p>;
  if (!d.terminals.length) return <p className="text-muted-foreground">No loading positions at these ports.</p>;
  const towns: [string, any[]][] = [];
  for (const x of d.terminals) { const k = x.town ?? x.port; const last = towns.at(-1); if (last && last[0] === k) last[1].push(x); else towns.push([k, [x]]); }
  return (
    <div>
      <h2 className="mb-1 text-lg font-semibold">River <span className="text-sm font-normal text-muted-foreground">upstream → downstream, {d.report.label}</span></h2>
      <p className="mb-4 text-[13px] text-muted-foreground">Days of line-up = tonnes due in the next 7 days ÷ MAGyP's daily loading pace last week. Blank when MAGyP has no figure for the terminal.</p>
      <ol className="relative flex flex-col gap-6 border-l-4 border-river/70 pl-5">
        {towns.map(([town, ts]) => (
          <li key={town}>
            <h3 className="mb-2 text-sm font-semibold tracking-wide text-muted-foreground uppercase">{town}</h3>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {ts.map((x) => (
                <Card key={x.port + x.terminal} className="flex flex-col gap-2.5 p-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="font-semibold">{x.terminal}</div>
                    {x.operator && <div className="text-xs text-muted-foreground">{x.operator}</div>}
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-sm">
                    {(["berthed", "arrived", "expected"] as const).map((s) => (
                      <div key={s} title={x[s].vessels.join(", ")}>
                        <div className="num text-lg font-semibold">{x[s].vessels.length}</div>
                        <div className="text-xs text-muted-foreground">{s === "berthed" ? "alongside" : s} · <span className="num">{t(x[s].tons)} t</span></div>
                      </div>
                    ))}
                  </div>
                  {x.cargo_mix.length > 0 && <CargoBar mix={x.cargo_mix} />}
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span>Days of line-up: <span className="num font-medium text-foreground">{x.days_of_lineup ?? "—"}</span></span>
                    {x.waiting_now.length > 0 && <span>Waiting: {[...new Map(x.waiting_now.map((w: any) => [w.vessel, w])).values()].map((w: any) => `${w.vessel}${w.days != null ? ` ${w.days} d` : w.since_doubtful ? ` (arrival ${dm(w.since)}?)` : ""}`).join(", ")}</span>}
                  </div>
                </Card>
              ))}
            </div>
          </li>
        ))}
      </ol>
      {d.notes?.length > 0 && <ul className="mt-4 list-disc pl-5 text-[13px] text-muted-foreground">{d.notes.map((n: string) => <li key={n}>{n}</li>)}</ul>}
    </div>
  );
}
