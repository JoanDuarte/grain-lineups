import { useState } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Cargo } from "@/components/cargo";
import { dm, t } from "@/format";

const STATUS: Record<string, string> = { berthed: "Alongside", arrived: "Arrived", expected: "Expected", unknown: "Unknown" };

export function Lineup({ rows, magyp }: { rows: any[]; magyp: any }) {
  const [q, setQ] = useState("");
  const f = q.trim().toUpperCase();
  const shown = f ? rows.filter((r) => [r.vessel, r.terminal, r.commodity, r.destination, r.charterer].some((v) => String(v ?? "").toUpperCase().includes(f))) : rows;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Line-up <span className="text-sm font-normal text-muted-foreground">{shown.length} positions</span></h2>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter vessel, terminal, cargo, destination…" aria-label="Filter line-up"
          className="h-9 w-full max-w-xs rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <Table>
          <TableHeader><TableRow>
            <TableHead>Status</TableHead><TableHead>Terminal</TableHead><TableHead>Vessel</TableHead><TableHead>Cargo</TableHead>
            <TableHead className="text-right">Tons</TableHead><TableHead>ETA</TableHead><TableHead>ETB</TableHead><TableHead>Destination</TableHead><TableHead>Shipper</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {shown.map((r, i) => (
              <TableRow key={i}>
                <TableCell>{STATUS[r.status] ?? r.status}</TableCell>
                <TableCell>{r.port} / {r.terminal ?? r.terminal_raw ?? "—"}</TableCell>
                <TableCell className="font-medium">{r.vessel}</TableCell>
                <TableCell><Cargo commodity={r.commodity} raw={r.commodity_raw} />{r.operation === "discharge" && <span className="ml-1 text-xs text-muted-foreground">(disch.)</span>}</TableCell>
                <TableCell className="num text-right">{t(r.tons)}</TableCell>
                <TableCell className="num" title={r.eta_ref ?? undefined}>{dm(r.eta)}</TableCell>
                <TableCell className="num">{dm(r.etb)}</TableCell>
                <TableCell>{r.destination ?? "—"}</TableCell>
                <TableCell>{r.charterer ?? "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {magyp?.rows?.length > 0 && (
        <div>
          <h3 className="mb-2 font-semibold">MAGyP: to load in the next 15 days <span className="text-sm font-normal text-muted-foreground">as of {dm(magyp.as_of)}</span></h3>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
            {magyp.rows.map((r: any, i: number) => <span key={i}>{r.port} · {r.commodity_raw}: <span className="num">{t(r.tons)} t</span></span>)}
          </div>
        </div>
      )}
    </div>
  );
}
