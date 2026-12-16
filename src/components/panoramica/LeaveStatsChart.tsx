import type { LeaveTotals } from "@/lib/panoramica-utils";
import { LEAVE_TYPE_LABELS } from "@/lib/constants";
import { formatAmount } from "@/lib/leave-format";
import { cn } from "@/lib/utils";

type Row = { label: string; value: number; unit: "gg" | "h" };

// Assenze dell'anno come elenco, divise tra quelle che scalano i saldi e
// quelle fuori monte. Prima era un grafico a barre che metteva giorni e ore
// sullo stesso asse: i numeri non erano confrontabili.
export function LeaveStatsChart({ totals }: { totals: LeaveTotals }) {
  const inAllowance: Row[] = [
    { label: LEAVE_TYPE_LABELS.ferie, value: totals.ferieDays, unit: "gg" },
    { label: LEAVE_TYPE_LABELS.permesso, value: totals.permessoHours, unit: "h" },
    { label: "Assenze (P.IVA)", value: totals.assenzeDays, unit: "gg" },
  ];
  const outside: Row[] = [
    { label: LEAVE_TYPE_LABELS.malattia, value: totals.malattiaDays, unit: "gg" },
    { label: LEAVE_TYPE_LABELS.recupero, value: totals.recuperoDays, unit: "gg" },
    { label: `${LEAVE_TYPE_LABELS.recupero} (ore)`, value: totals.recuperoHours, unit: "h" },
    { label: "Non retribuite (P.IVA)", value: totals.assenzeExtraDays, unit: "gg" },
    { label: LEAVE_TYPE_LABELS.permesso_104, value: totals.permesso104Days, unit: "gg" },
    { label: `${LEAVE_TYPE_LABELS.permesso_104} (ore)`, value: totals.permesso104Hours, unit: "h" },
  ];

  return (
    <div className="grid grid-cols-1 gap-x-8 gap-y-6 sm:grid-cols-2">
      <Group title="Scalano i saldi" rows={inAllowance} />
      <Group title="Fuori monte" rows={outside} />
    </div>
  );
}

function Group({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <div>
      <p className="text-2xs font-medium tracking-label text-muted-foreground uppercase">{title}</p>
      <dl className="mt-1 divide-y divide-border-subtle text-sm">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-3 py-2">
            <dt className="text-muted-foreground">{row.label}</dt>
            {/* Gli zeri restano più chiari: si vede subito cosa c'è stato. */}
            <dd
              className={cn(
                "shrink-0 font-medium tabular-nums",
                row.value > 0 ? "text-foreground" : "text-muted-foreground/60"
              )}
            >
              {formatAmount(row.value)} {row.unit}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
