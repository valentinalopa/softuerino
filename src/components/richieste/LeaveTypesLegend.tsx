import { CircleHelp } from "lucide-react";
import { LEAVE_STYLES, HOURLY_STYLES } from "@/components/presenze/attendance-styles";
import {
  LEAVE_TYPE_LABELS,
  PARTITA_IVA_ASSENZE_DAYS_PER_YEAR,
  type EmploymentType,
  type LeaveType,
} from "@/lib/constants";
import { cn } from "@/lib/utils";

// Legenda dei tipi di richiesta, per dipendenti e partite IVA: cosa sono,
// da quale saldo scalano, se a giorni o a ore e chi li decide. Le regole
// stanno in constants.ts (tipi per rapporto) e leave-balance.ts (conteggi):
// se cambiano lì, va aggiornato anche questo testo.

type LegendEntry = {
  type: LeaveType;
  description: string;
  unit: string;
  charges: string;
  decision: string;
};

const RECUPERO: LegendEntry = {
  type: "recupero",
  description:
    "Compensa ore lavorate in più, prima (es. una trasferta) o dopo (manchi e poi recuperi). Va indicato il motivo, oppure collegato a un recupero da fare.",
  unit: "Giorni o ore",
  charges: "Nessun saldo",
  decision: "Da approvare",
};

const DIPENDENTE: LegendEntry[] = [
  {
    type: "ferie",
    description: "Giorni di riposo retribuiti.",
    unit: "Giorni",
    charges: "Ferie",
    decision: "Da approvare",
  },
  {
    type: "permesso",
    description: "Qualche ora di assenza in una giornata, con la fascia dalle/alle.",
    unit: "Ore",
    charges: "Permessi ROL",
    decision: "Da approvare",
  },
  RECUPERO,
  {
    type: "permesso_104",
    description: "Permesso della legge 104. Lo vedono solo l'interessato e gli admin.",
    unit: "Giorni o ore",
    charges: "Nessun saldo (non scala ferie né ROL)",
    decision: "Lo decide un admin",
  },
  {
    type: "malattia",
    description: "Si registra e basta. Agli altri colleghi compare come una generica assenza.",
    unit: "Giorni",
    charges: "Nessun saldo, nessun tetto",
    decision: "Nessuna approvazione",
  },
  {
    type: "chiusura",
    description: "Giorni in cui l'azienda è chiusa per tutti: non si chiede, la inserisce un admin.",
    unit: "Giorni",
    charges: "Ferie",
    decision: "Inserita da un admin",
  },
];

const PARTITA_IVA: LegendEntry[] = [
  {
    type: "assenza",
    description: `Qualsiasi assenza (riposo, malattia, impegni): un unico monte di ${PARTITA_IVA_ASSENZE_DAYS_PER_YEAR} giorni l'anno. A ore scala una frazione di giornata.`,
    unit: "Giorni o ore",
    charges: "Monte assenze",
    decision: "Da approvare",
  },
  RECUPERO,
  {
    type: "assenza_extra",
    description: "Giorno in più oltre il monte, senza lavoro da compensare.",
    unit: "Giorni",
    charges: "Nessun saldo",
    decision: "Da approvare",
  },
  {
    type: "chiusura",
    description: "Giorni in cui l'azienda è chiusa per tutti: non si chiede, la inserisce un admin.",
    unit: "Giorni",
    charges: "Monte assenze",
    decision: "Inserita da un admin",
  },
];

const GROUPS: { key: EmploymentType; title: string; entries: LegendEntry[] }[] = [
  { key: "dipendente", title: "Dipendenti", entries: DIPENDENTE },
  { key: "partita_iva", title: "Partite IVA", entries: PARTITA_IVA },
];

function styleOf(type: LeaveType) {
  if (type === "permesso") return HOURLY_STYLES.permesso;
  return LEAVE_STYLES[type as keyof typeof LEAVE_STYLES];
}

export function LeaveTypesLegend({ employmentType }: { employmentType: EmploymentType }) {
  // Prima il gruppo di chi guarda.
  const groups = [...GROUPS].sort((a, b) => Number(b.key === employmentType) - Number(a.key === employmentType));

  return (
    <details className="surface group">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
        <CircleHelp className="size-4 text-muted-foreground" />
        Legenda dei tipi di assenza
        <span className="ml-auto text-xs font-normal text-muted-foreground group-open:hidden">Mostra</span>
        <span className="ml-auto hidden text-xs font-normal text-muted-foreground group-open:inline">Nascondi</span>
      </summary>
      <div className="grid gap-6 border-t border-surface-border px-4 py-4 lg:grid-cols-2">
        {groups.map((group) => (
          <section key={group.key} className="space-y-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              {group.title}
              {group.key === employmentType && (
                <span className="rounded-full border px-2 py-0.5 text-xs font-normal text-muted-foreground">
                  il tuo rapporto
                </span>
              )}
            </h3>
            <ul className="space-y-3">
              {group.entries.map((entry) => {
                const style = styleOf(entry.type);
                const Icon = style?.icon;
                return (
                  <li key={entry.type} className="space-y-1">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium",
                        style?.chip
                      )}
                    >
                      {Icon && <Icon className="size-3.5" />}
                      {LEAVE_TYPE_LABELS[entry.type]}
                    </span>
                    <p className="text-sm">{entry.description}</p>
                    <dl className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
                      <div>
                        <dt className="inline">Durata: </dt>
                        <dd className="inline text-foreground">{entry.unit}</dd>
                      </div>
                      <div>
                        <dt className="inline">Scala da: </dt>
                        <dd className="inline text-foreground">{entry.charges}</dd>
                      </div>
                      <div>
                        <dt className="inline">Decisione: </dt>
                        <dd className="inline text-foreground">{entry.decision}</dd>
                      </div>
                    </dl>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </details>
  );
}
