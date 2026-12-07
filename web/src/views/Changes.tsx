import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Cargo } from "@/components/cargo";
import { dm, t } from "@/format";

export type ChangeKind = "sailed" | "arrived" | "new" | "eta" | "tonnage" | "dropped";
const LABEL: Record<ChangeKind, string> = { sailed: "Sailed", arrived: "Arrived", new: "New", eta: "ETA moved", tonnage: "Tonnage", dropped: "Dropped" };

function detail(c: any) {
  if (c.kind === "eta") return `${dm(c.was)} → ${dm(c.now)}${c.shift_days ? ` (${c.shift_days > 0 ? "+" : ""}${c.shift_days} d)` : ""}`;
  if (c.kind === "tonnage") return `${t(c.was)} → ${t(c.now)} t`;
  if (c.kind === "arrived") return c.status?.[1] === "berthed" ? "now alongside" : "at anchorage";
  return null;
}

export function Changes({ changes, filter, onClear }: { changes: any; filter: ChangeKind | null; onClear: () => void }) {
  if (!changes) return <p className="text-muted-foreground">Changes appear once two NABSA reports are stored.</p>;
  const list = filter ? changes.list.filter((c: any) => c.kind === filter) : changes.list;
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">What changed <span className="text-sm font-normal text-muted-foreground">{changes.from_report.label} → {changes.to_report.label}</span></h2>
        {filter && <Button variant="ghost" size="sm" onClick={onClear}>Show all {changes.list.length}</Button>}
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <Table>
          <TableHeader><TableRow>
            <TableHead>Vessel</TableHead><TableHead>Port</TableHead><TableHead>Terminal</TableHead><TableHead>Cargo</TableHead>
            <TableHead className="text-right">Tons</TableHead><TableHead>ETA</TableHead><TableHead>Change</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {list.map((c: any, i: number) => (
              <TableRow key={i}>
                <TableCell className="font-medium">{c.vessel}</TableCell>
                <TableCell>{c.port}</TableCell>
                <TableCell>{c.terminal ?? "—"}</TableCell>
                <TableCell><Cargo commodity={c.commodity} /></TableCell>
                <TableCell className="num text-right">{t(c.tons)}</TableCell>
                <TableCell className="num">{dm(c.eta ?? c.etb)}</TableCell>
                <TableCell>
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <Badge variant={c.kind}>{LABEL[c.kind as ChangeKind]}</Badge>
                    {c.month_typo && <Badge variant="typo" title="Shift of about a month: likely a typo in the month">month typo?</Badge>}
                    {detail(c) && <span className="num text-[13px] text-muted-foreground">{detail(c)}</span>}
                  </span>
                </TableCell>
              </TableRow>
            ))}
            {!list.length && <TableRow><TableCell colSpan={7} className="text-muted-foreground">Nothing in this category.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </div>
      {changes.ref_updates > 0 && <p className="mt-2 text-[13px] text-muted-foreground">{changes.ref_updates} positions only changed their ETA reference (e.g. Recalada → port): not counted as moves.</p>}
    </div>
  );
}
