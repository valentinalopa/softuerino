import { CornerDownRight } from "lucide-react";
import { formatHours } from "@/lib/ore-utils";
import type { ClientBreakdownRow } from "@/lib/panoramica-utils";

// Totale per cliente (voci comprese) con la quota sul totale, e sotto come si
// dividono le ore: dirette sul cliente e su ciascuna voce. Il colore della
// barra è quello del cliente nel grafico (grigio per chi sta in "Altri").
export function ClientBreakdownTable({
  rows,
  colors = {},
}: {
  rows: ClientBreakdownRow[];
  colors?: Record<string, string>;
}) {
  if (rows.length === 0) {
    return <p className="py-6 text-center text-sm text-muted-foreground">Nessuna ora loggata ancora.</p>;
  }
  const total = rows.reduce((sum, row) => sum + row.hours, 0);
  const max = Math.max(...rows.map((row) => row.hours));

  return (
    <ul className="divide-y divide-border-subtle text-sm">
      {rows.map((row) => {
        const share = total > 0 ? Math.round((row.hours / total) * 100) : 0;
        return (
          <li key={row.id} className="py-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate font-medium text-foreground">{row.name}</span>
              <span className="shrink-0 tabular-nums">
                <span className="font-semibold text-foreground">{formatHours(row.hours)} h</span>
                <span className="ml-2 inline-block w-9 text-right text-xs text-muted-foreground">{share}%</span>
              </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div
                className="h-full rounded-full"
                style={{
                  width: `${max > 0 ? (row.hours / max) * 100 : 0}%`,
                  background: colors[row.id] ?? "var(--neutral-tone)",
                }}
              />
            </div>
            {row.parts.length > 0 && (
              <ul className="mt-2 space-y-1 text-muted-foreground">
                {row.parts.map((part) => (
                  <li key={part.id} className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-1.5 pl-1">
                      <CornerDownRight className="size-3.5 shrink-0" aria-hidden />
                      <span className="truncate">{part.id === row.id ? "Ore dirette" : part.name}</span>
                    </span>
                    <span className="shrink-0 pr-11 tabular-nums">{formatHours(part.hours)} h</span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}
