import { Fragment } from "react";
import { dm } from "@/format";
import { useApi } from "@/lib/use-api";

/** Weekly note: every number cites a fact [F#]; hovering a citation shows the fact. */
export function Note() {
  const { data: d, error, loading } = useApi("/api/note");
  if (error) return <p className="text-destructive">{error}</p>;
  if (loading || !d) return <p className="text-muted-foreground">Loading…</p>;
  if (!d.body) return <p className="text-muted-foreground">No weekly note yet. It is written on Fridays from the stored facts, and only kept if every number matches a cited fact.</p>;
  const facts = new Map<string, string>(d.facts.map((f: any) => [f.id, f.text]));
  const cite = (line: string) => line.split(/(\[F\d+\])/).map((p, i) => {
    const id = p.match(/^\[(F\d+)\]$/)?.[1];
    return id ? <sup key={i} className="ml-0.5"><a href={`#${id}`} title={facts.get(id)} className="text-primary no-underline">{id}</a></sup> : <Fragment key={i}>{p.replace(/^[-*]\s+|\*\*/g, "")}</Fragment>;
  });
  const [head, ...rest] = d.body.split("\n").filter((l: string) => l.trim());
  return (
    <div className="grid gap-8 lg:grid-cols-[1.4fr_1fr]">
      <article>
        <div className="text-[13px] text-muted-foreground">Week of {dm(d.week_start)} · {d.model}</div>
        <h2 className="mt-1 text-xl font-semibold">{cite(head.replace(/^#+\s*/, ""))}</h2>
        <ul className="mt-3 flex list-disc flex-col gap-2 pl-5">{rest.map((l: string, i: number) => <li key={i}>{cite(l)}</li>)}</ul>
      </article>
      <aside>
        <h3 className="mb-2 text-sm font-semibold text-muted-foreground">Facts the note may use</h3>
        <ol className="flex flex-col gap-1.5 text-[13px]">{d.facts.map((f: any) => <li key={f.id} id={f.id}><span className="num font-medium text-primary">{f.id}</span> {f.text}</li>)}</ol>
      </aside>
    </div>
  );
}
