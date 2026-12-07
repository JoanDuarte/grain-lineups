import { cargoColor, cargoLabel } from "@/format";

export function Cargo({ commodity, raw }: { commodity: string; raw?: string | null }) {
  return (
    <span className="inline-flex items-center gap-1.5" title={raw ?? undefined}>
      <span className="size-2 shrink-0 rounded-[2px]" style={{ background: cargoColor(commodity) }} />
      {cargoLabel(commodity)}
    </span>
  );
}

/** Stacked bar of tonnage shares. Percentages come from the API (largest-remainder rounding, sums to 100). */
export function CargoBar({ mix, band = false, legend = true }: { mix: { cargo: string; tons: number; pct: number }[]; band?: boolean; legend?: boolean }) {
  return (
    <div>
      <div className="flex h-2.5 overflow-hidden rounded-sm" role="img" aria-label={mix.map((m) => `${cargoLabel(m.cargo)} ${m.pct}%`).join(", ")}>
        {mix.map((m) => <div key={m.cargo} style={{ width: `${m.pct}%`, background: cargoColor(m.cargo, band) }} />)}
      </div>
      {legend && (
        <div className="mt-1.5 flex flex-wrap gap-x-3.5 gap-y-1 text-xs opacity-85">
          {mix.map((m) => <span key={m.cargo}>{m.cargo === "other" ? "Other" : cargoLabel(m.cargo).replace(/^./, (c) => c.toUpperCase())} {m.pct}%</span>)}
        </div>
      )}
    </div>
  );
}
