import Link from "next/link";
import { ChevronRight, Download } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/auth/session";
import { getReport } from "@/lib/services/report";
import { dateKey, monthQuery } from "@/lib/attendance-utils";
import { sortClientsByParent } from "@/lib/clients";
import { byName } from "@/lib/utils";
import { SectionTitle } from "@/components/SectionTitle";
import { PersonClientHoursExport } from "@/components/panoramica/PersonClientHoursExport";
import { ReportBody } from "@/components/panoramica/ReportBody";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Report" };

// Report: solo analisi ed esportazioni. Le cose da fare (richieste da
// approvare) stanno in Oggi e in Richieste.
export default async function ReportPage() {
  const user = await requireAdmin();

  const now = new Date();
  const yearStart = new Date(now.getFullYear(), 0, 1);

  const [report, exportPeople, exportClients] = await Promise.all([
    getReport(user, now),
    // Per l'export "ore di una persona su un cliente": anche chi non è più
    // attivo, le sue ore restano.
    prisma.user.findMany({ select: { id: true, name: true, active: true } }),
    prisma.client.findMany({ select: { id: true, name: true, parentId: true, parent: { select: { name: true } } } }),
  ]);
  const exportClientOptions = sortClientsByParent(exportClients).map((c) => ({
    id: c.id,
    name: c.name,
    isChild: Boolean(c.parentId),
  }));
  // Attivi prima, poi gli ex.
  const exportPeopleOptions = exportPeople.sort((a, b) => Number(b.active) - Number(a.active) || byName(a, b));

  return (
    <div className="space-y-6">
      <div>
        <h1>Report</h1>
        <p className="text-sm text-muted-foreground">
          Ore per cliente e assenze di tutto il team, con le esportazioni.
        </p>
      </div>

      <ReportBody
        report={report}
        exportHref="/api/ore-clienti"
        leaveTitle={`Assenze del team nel ${report.year}`}
        aside={
          <section aria-labelledby="esportazioni" className="space-y-3">
            <SectionTitle id="esportazioni">Esportazioni</SectionTitle>
            <ul className="surface divide-y divide-border-subtle px-5 py-1 text-sm">
              <li>
                <a href="/api/ore-clienti" className="group flex items-center gap-3 py-3">
                  <Download className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium group-hover:underline">Ore per cliente (CSV)</span>
                    <span className="block text-xs text-muted-foreground">
                      Ultimi {report.months} mesi, con la ripartizione delle voci
                    </span>
                  </span>
                </a>
              </li>
              <li>
                <PersonClientHoursExport
                  people={exportPeopleOptions}
                  clients={exportClientOptions}
                  defaultFrom={dateKey(yearStart)}
                  defaultTo={dateKey(now)}
                />
              </li>
              <li>
                <a href={`/api/riepilogo-mensile?month=${monthQuery(now)}`} className="group flex items-center gap-3 py-3">
                  <Download className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium group-hover:underline">Riepilogo assenze del mese (CSV)</span>
                    <span className="block text-xs text-muted-foreground">Per il consulente del lavoro</span>
                  </span>
                </a>
              </li>
              <li>
                <Link href="/richieste?vista=team&view=mensile" className="group flex items-center gap-3 py-3">
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium group-hover:underline">Riepilogo mensile, altri mesi</span>
                    <span className="block text-xs text-muted-foreground">In Richieste → Del team</span>
                  </span>
                </Link>
              </li>
            </ul>
          </section>
        }
      />
    </div>
  );
}
