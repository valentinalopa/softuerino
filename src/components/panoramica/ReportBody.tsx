import { Download } from "lucide-react";
import type { getReport } from "@/lib/services/report";
import { formatHours } from "@/lib/ore-utils";
import { formatAmount } from "@/lib/leave-format";
import { buttonVariants } from "@/components/ui/button";
import { SectionTitle } from "@/components/SectionTitle";
import { BalanceStat, BalanceStrip } from "@/components/saldi/BalanceStrip";
import { ClientBreakdownTable } from "./ClientBreakdownTable";
import { HoursByClientChart } from "./HoursByClientChart";
import { LeaveStatsChart } from "./LeaveStatsChart";
import { clientColor } from "./chart-colors";

type Report = Awaited<ReturnType<typeof getReport>>;

// Corpo del report, uguale per tutto il team (/panoramica) e per una persona
// (scheda membro): prima i numeri, poi le ore per cliente (andamento e
// ripartizione affiancati), poi le assenze. Le card con un titolo ciascuna
// sono diventate sezioni.
export function ReportBody({
  report,
  exportHref,
  leaveTitle,
  aside,
}: {
  report: Report;
  // Link al CSV delle ore per cliente, accanto al titolo della sezione.
  exportHref?: string;
  leaveTitle: string;
  // Sezione affiancata alle assenze (le esportazioni nella pagina Report).
  aside?: React.ReactNode;
}) {
  const { rows, clients } = report.hoursByMonth;
  const monthTotal = (row?: (typeof rows)[number]) =>
    row ? clients.reduce((sum, client) => sum + Number(row[client.id] ?? 0), 0) : 0;
  const thisMonth = monthTotal(rows.at(-1));
  const lastMonth = monthTotal(rows.at(-2));
  const total = report.clientTotals.reduce((sum, t) => sum + t.hours, 0);
  const colors = Object.fromEntries(report.clientTotals.map((t, i) => [t.id, clientColor(t.id, i)]));

  return (
    <div className="space-y-6">
      <BalanceStrip count={4} columns="grid-cols-2 @4xl:grid-cols-4">
        <BalanceStat
          label={`Ore in ${report.months} mesi`}
          value={formatHours(total)}
          unit="h"
          sub={`su ${report.clientBreakdown.rows.length} ${report.clientBreakdown.rows.length === 1 ? "cliente" : "clienti"}`}
        />
        <BalanceStat
          label="Ore questo mese"
          value={formatHours(thisMonth)}
          unit="h"
          sub={`${formatHours(lastMonth)} h il mese scorso`}
        />
        <BalanceStat
          label={`Ferie ${report.year}`}
          value={formatAmount(report.leaveTotals.ferieDays)}
          unit="gg"
          sub={`${formatAmount(report.leaveTotals.permessoHours)} h di permessi ROL`}
        />
        <BalanceStat
          label={`Malattia ${report.year}`}
          value={formatAmount(report.leaveTotals.malattiaDays)}
          unit="gg"
          sub="fuori monte"
        />
      </BalanceStrip>

      <section aria-labelledby="ore-clienti" className="space-y-3">
        <SectionTitle
          id="ore-clienti"
          trailing={
            exportHref && (
              <a href={exportHref} className={buttonVariants({ variant: "outline", size: "sm" })}>
                <Download />
                Esporta CSV
              </a>
            )
          }
        >
          Ore per cliente
        </SectionTitle>
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-5">
          <div className="surface p-5 lg:col-span-3">
            <p className="mb-4 text-sm text-muted-foreground">Mese per mese, ultimi {report.months} mesi</p>
            <HoursByClientChart rows={rows} clients={clients} />
          </div>
          <div className="surface px-5 py-2 lg:col-span-2">
            <ClientBreakdownTable rows={report.clientBreakdown.rows} colors={colors} />
          </div>
        </div>
      </section>

      <div className={aside ? "grid grid-cols-1 items-start gap-8 lg:grid-cols-2" : "max-w-3xl"}>
        <section aria-labelledby="assenze" className="space-y-3">
          <SectionTitle id="assenze">{leaveTitle}</SectionTitle>
          <div className="surface p-5">
            <LeaveStatsChart totals={report.leaveTotals} />
          </div>
        </section>
        {aside}
      </div>
    </div>
  );
}
