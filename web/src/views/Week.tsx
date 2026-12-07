import { useEffect, useState } from "react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, cargoLabel, dm, t } from "@/format";

const KEYS = ["terminal", "commodity", "charterer", "destination"] as const;

export function Week({ ports }: { ports: string }) {
  const [key, setKey] = useState<string>("terminal");
  const [d, setD] = useState<any>(null);
  useEffect(() => {
    // Ignore a response that lands after the grouping changed: its rows have no field for the new key.
    let live = true;
    setD(null);
    api(`/api/week?group_by=${key}&ports=${encodeURIComponent(ports)}`).then((x) => live && setD(x));
    return () => { live = false; };
  }, [ports, key]);
  const f = d?.flows;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Tonnes sailed per week <span className="text-sm font-normal text-muted-foreground">weeks start Monday</span></h2>
        <Tabs value={key} onValueChange={(v) => { setD(null); setKey(v); }}><TabsList aria-label="Group by">{KEYS.map((k) => <TabsTrigger key={k} value={k}>{k === "charterer" ? "shipper" : k}</TabsTrigger>)}</TabsList></Tabs>
      </div>
      {!f ? <p className="text-muted-foreground">Loading…</p> : !f.weeks.length ? <p className="text-muted-foreground">No sailings recorded yet: history starts with the second stored report.</p> : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader><TableRow>
                <TableHead>{key === "charterer" ? "Shipper" : key[0].toUpperCase() + key.slice(1)}</TableHead>
                {f.weeks.map((w: string) => <TableHead key={w} className="text-right">{dm(w)}</TableHead>)}
                <TableHead className="text-right">vs prev.</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {f.rows.map((r: any) => (
                  <TableRow key={r[key]}>
                    <TableCell className="font-medium">{key === "commodity" ? cargoLabel(r[key]) : r[key]}</TableCell>
                    {f.weeks.map((w: string) => <TableCell key={w} className="num text-right">{r.by_week[w] ? t(r.by_week[w]) : "·"}</TableCell>)}
                    <TableCell className="num text-right">{r.vs_previous_pct == null ? "—" : `${r.vs_previous_pct > 0 ? "+" : ""}${r.vs_previous_pct}%`}</TableCell>
                  </TableRow>
                ))}
                <TableRow className="font-semibold">
                  <TableCell>Total sailed</TableCell>
                  {f.weeks.map((w: string) => <TableCell key={w} className="num text-right">{t(f.totals[w])}</TableCell>)}
                  <TableCell />
                </TableRow>
                <TableRow className="text-muted-foreground">
                  <TableCell>MAGyP loaded</TableCell>
                  {f.weeks.map((w: string) => <TableCell key={w} className="num text-right" title={f.magyp_loaded_by_week[w]?.period}>{f.magyp_loaded_by_week[w] ? t(f.magyp_loaded_by_week[w].tons) : "·"}</TableCell>)}
                  <TableCell />
                </TableRow>
              </TableBody>
            </Table>
          </div>
          <p className="text-[13px] text-muted-foreground">Sailed = a position that left the line-up while alongside. MAGyP's weeks run Tuesday–Monday and are filed under the week they start in. History since {dm(f.coverage?.first_report)}.</p>
        </>
      )}
    </div>
  );
}
