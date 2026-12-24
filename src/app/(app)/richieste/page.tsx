import { Clock3 } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth/session";
import { startOfDay } from "@/lib/calendar-utils";
import { getLeaveBalance } from "@/lib/leave-balance";
import { getRecoveryCreditsForUsers, toOpenRecoveryCredits, type RecoveryCreditView } from "@/lib/recovery-credits";
import {
  MISSING_BALANCE_TEXT,
  formatAmount,
  formatToRecover,
  hourBalanceDetail,
  hoursAsDays,
} from "@/lib/leave-format";
import { formatWhen } from "@/lib/leave-format";
import { NewLeaveRequestDialog } from "@/components/NewLeaveRequestDialog";
import { SegmentedLinkTabs } from "@/components/SegmentedLinkTabs";
import { LeaveRequestsTable, StatusBadge } from "@/components/richieste/LeaveRequestsTable";
import { NotificationCard, NotificationItem } from "@/components/richieste/NotificationCard";
import { PayslipComparison } from "@/components/team/PayslipComparison";
import { SectionTitle } from "@/components/SectionTitle";
import { BalanceStat, BalanceStrip } from "@/components/saldi/BalanceStrip";
import { LEAVE_TYPE_LABELS, PARTITA_IVA_ASSENZE_DAYS_PER_YEAR, type EmploymentType } from "@/lib/constants";
import { Card, CardContent } from "@/components/ui/card";
import { canDecideOwnLeave, isAdminRole, SENSITIVE_LEAVE_TYPES } from "@/lib/constants";
import { peopleInScope } from "@/lib/permissions";
import { maskLeaveForViewer } from "@/lib/leave-privacy";
import { AllPendingView, TeamRequestsView, type TeamParams } from "@/components/richieste/TeamRequestsViews";
import { LeaveTypesLegend } from "@/components/richieste/LeaveTypesLegend";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Richieste" };

type Range = "upcoming" | "past";
type Vista = "mie" | "da-approvare" | "team";
type Viewer = Awaited<ReturnType<typeof requireUser>>;

// Richieste: una sola pagina per tutte le richieste di assenza.
// - Le mie: saldi e richieste personali, uguale per tutti.
// - Da approvare: per chi può approvare (admin: tutte; responsabili: quelle
//   del reparto, secondo Ruoli e permessi).
// - Del team: admin e super admin, richieste decise, storico, riepilogo
//   mensile e chiusure aziendali.
export default async function RichiestePage({
  searchParams,
}: {
  searchParams: Promise<{ vista?: string; range?: string } & TeamParams>;
}) {
  const user = await requireUser();
  const params = await searchParams;
  const isAdmin = isAdminRole(user.role);
  // Admin: tutte tranne le proprie (le decide un altro admin); gli altri: le
  // persone su cui hanno il permesso "Approvare", mai sé stessi.
  const approveScope = isAdmin ? "all" : await peopleInScope(user, "approvare");
  const canApprove = approveScope === "all" || approveScope.length > 0;
  const pendingCount = canApprove
    ? await prisma.leaveRequest.count({
        where: {
          status: "pending",
          user:
            approveScope === "all"
              ? canDecideOwnLeave(user.role) ? {} : { id: { not: user.id } }
              : { id: { in: approveScope } },
        },
      })
    : 0;

  const vista: Vista =
    params.vista === "da-approvare" && canApprove ? "da-approvare" : params.vista === "team" && isAdmin ? "team" : "mie";

  const [balance, recoveryCredits, people] = await Promise.all([
    getLeaveBalance(user.id, user.employmentType as EmploymentType),
    getRecoveryCreditsForUsers([user.id]),
    // Chi si può taggare nella nota: tutti tranne sé stessi.
    prisma.user.findMany({
      where: { active: true, id: { not: user.id } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);
  const ownCredits = recoveryCredits.get(user.id) ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1>Richieste</h1>
          <p className="text-sm text-muted-foreground">
            {user.employmentType === "partita_iva"
              ? "Richieste di assenza, anche fuori monte."
              : "Richieste di ferie, permessi, recuperi e malattia."}
          </p>
        </div>
        {/* Richiesta per sé: quelle per conto di altri si registrano dalla
            scheda della persona in Persone. */}
        <NewLeaveRequestDialog
          employmentType={user.employmentType as EmploymentType}
          charges={balance.charges}
          recoveryCredits={toOpenRecoveryCredits(ownCredits)}
          people={people}
        />
      </div>

      {(canApprove || isAdmin) && (
        <SegmentedLinkTabs
          items={[
            { key: "mie", label: "Le mie", href: "/richieste", active: vista === "mie" },
            ...(canApprove
              ? [
                  {
                    key: "da-approvare",
                    label: `Da approvare (${pendingCount})`,
                    href: "/richieste?vista=da-approvare",
                    active: vista === "da-approvare",
                  },
                ]
              : []),
            ...(isAdmin ? [{ key: "team", label: "Del team", href: "/richieste?vista=team", active: vista === "team" }] : []),
          ]}
        />
      )}

      {vista === "mie" && (
        <MyRequestsView
          user={user}
          range={params.range === "past" ? "past" : "upcoming"}
          balance={balance}
          ownCredits={ownCredits}
          people={people}
        />
      )}
      {vista === "da-approvare" &&
        (isAdmin ? (
          <AllPendingView canDelete={user.role === "super_admin"} viewerId={user.id} />
        ) : (
          <ScopedPendingView user={user} scope={approveScope} />
        ))}
      {vista === "team" && <TeamRequestsView params={params} canDelete={user.role === "super_admin"} viewerId={user.id} />}

      <LeaveTypesLegend employmentType={user.employmentType as EmploymentType} />
    </div>
  );
}

// Da approvare per i responsabili: le richieste in attesa delle persone su
// cui hanno il permesso, senza malattia e 104 (dati sanitari, li decide un admin).
async function ScopedPendingView({ user, scope }: { user: Viewer; scope: string[] | "all" }) {
  const pending = await prisma.leaveRequest.findMany({
    where: {
      status: "pending",
      // Malattia e 104 li decide solo un admin.
      ...(isAdminRole(user.role) ? {} : { type: { notIn: [...SENSITIVE_LEAVE_TYPES] } }),
      user: scope === "all" ? (canDecideOwnLeave(user.role) ? {} : { id: { not: user.id } }) : { id: { in: scope } },
    },
    include: {
      user: { select: { name: true } },
      recoveryCredit: { select: { reason: true, amount: true, unit: true } },
    },
    orderBy: { startDate: "asc" },
  });
  return (
    <Card>
      <CardContent>
        <LeaveRequestsTable
          requests={pending.map((r) => maskLeaveForViewer(r, user))}
          showMember
          showActions
          pendingOnly
          emptyMessage="Nessuna richiesta in attesa."
        />
      </CardContent>
    </Card>
  );
}

// Le mie: saldi, richieste in attesa di risposta e richieste personali.
async function MyRequestsView({
  user,
  range,
  balance,
  ownCredits,
  people,
}: {
  user: Viewer;
  range: Range;
  balance: Awaited<ReturnType<typeof getLeaveBalance>>;
  ownCredits: RecoveryCreditView[];
  people: { id: string; name: string }[];
}) {
  // endDate è salvato a mezzanotte dell'ultimo giorno (incluso): confrontare con
  // l'inizio di oggi, non con l'ora corrente, altrimenti una richiesta risulta
  // "conclusa" già dalle 00:01 del suo ultimo giorno.
  const today = startOfDay(new Date());
  const ownRequests = await prisma.leaveRequest.findMany({
    where: { userId: user.id },
    include: { recoveryCredit: { select: { reason: true, amount: true, unit: true } } },
    orderBy: { createdAt: "desc" },
  });
  const toRecover = formatToRecover(ownCredits);

  const ownPending = ownRequests.filter((request) => request.status === "pending");
  const ownUpcoming = ownRequests.filter((request) => request.endDate >= today);
  const ownPast = ownRequests.filter((request) => request.endDate < today);

  return (
    <>
      {ownPending.length > 0 && (
        <NotificationCard
          icon={Clock3}
          title={`Hai ${ownPending.length} richiest${ownPending.length === 1 ? "a" : "e"} in attesa di risposta`}
        >
          {ownPending.map((request) => (
            <NotificationItem key={request.id}>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <StatusBadge status="pending" />
                  <span>
                    {LEAVE_TYPE_LABELS[request.type as keyof typeof LEAVE_TYPE_LABELS] ?? request.type}
                  </span>
                </div>
                {request.note && (
                  <p className="mt-1 text-xs text-muted-foreground">Nota: {request.note}</p>
                )}
              </div>
              <span className="text-muted-foreground">
                {formatWhen(request)}
              </span>
            </NotificationItem>
          ))}
        </NotificationCard>
      )}

      <section aria-labelledby="saldi" className="space-y-3">
        <SectionTitle id="saldi">I tuoi saldi</SectionTitle>
        <BalanceStrip count={(balance.kind === "assenze" ? 1 : 3) + (toRecover ? 1 : 0)}>
          {balance.kind === "assenze" ? (
            <BalanceStat
              label="Assenze rimanenti"
              value={formatAmount(balance.assenzeRemaining)}
              unit="gg"
              negative={balance.assenzeRemaining < 0}
              sub={`su ${formatAmount(PARTITA_IVA_ASSENZE_DAYS_PER_YEAR)} l'anno`}
            />
          ) : (
            <>
              <BalanceStat
                label="Ferie"
                value={balance.ferie ? formatAmount(balance.ferie.remaining) : "—"}
                unit={balance.ferie ? hoursUnit(balance.ferie.remaining, balance.dailyHours) : undefined}
                negative={(balance.ferie?.remaining ?? 0) < 0}
                sub={balance.ferie ? hourBalanceDetail(balance.ferie, balance.dailyHours) : MISSING_BALANCE_TEXT}
              />
              <BalanceStat
                label="Permessi ROL"
                value={balance.permesso ? formatAmount(balance.permesso.remaining) : "—"}
                unit={balance.permesso ? hoursUnit(balance.permesso.remaining, balance.dailyHours) : undefined}
                negative={(balance.permesso?.remaining ?? 0) < 0}
                sub={balance.permesso ? hourBalanceDetail(balance.permesso, balance.dailyHours) : MISSING_BALANCE_TEXT}
              />
              <BalanceStat
                label="Malattia quest'anno"
                value={formatAmount(balance.malattiaDaysRegistered)}
                unit="gg"
                sub="nessun tetto"
              />
            </>
          )}
          {toRecover && (
            <BalanceStat
              label="Da recuperare"
              value={toRecover}
              sub={ownCredits
                .filter((credit) => credit.status !== "fatto")
                .map((credit) => credit.reason)
                .join(", ")}
            />
          )}
        </BalanceStrip>
      </section>

      {/* Le richieste vengono subito dopo i saldi: è quello per cui si apre la
          pagina. Il confronto con la busta paga è un dettaglio, in fondo. */}
      <section aria-labelledby="le-mie-richieste" className="space-y-3">
        <SectionTitle id="le-mie-richieste">Le mie richieste</SectionTitle>
        <SegmentedLinkTabs
          level="secondary"
          items={[
            {
              key: "upcoming",
              label: `Prossimi (${ownUpcoming.length})`,
              href: "/richieste",
              active: range === "upcoming",
            },
            {
              key: "past",
              label: `Conclusi (${ownPast.length})`,
              href: "/richieste?range=past",
              active: range === "past",
            },
          ]}
        />
        <Card>
          <CardContent>
            <LeaveRequestsTable
              requests={range === "upcoming" ? ownUpcoming : ownPast}
              canDelete={user.role === "super_admin"}
              own={{
                employmentType: user.employmentType as EmploymentType,
                charges: balance.charges,
                recoveryCredits: toOpenRecoveryCredits(ownCredits),
                people,
              }}
              emptyMessage={
                range === "upcoming" ? "Nessuna richiesta in programma. Per ferie, permessi o assenze usa «Nuova richiesta»." : "Nessuna richiesta conclusa."
              }
            />
          </CardContent>
        </Card>
      </section>

      {balance.kind === "dipendente" && balance.startMonth && balance.ferie && balance.permesso && (
        <section aria-labelledby="busta-paga" className="space-y-3">
          <SectionTitle id="busta-paga">Come nella busta paga</SectionTitle>
          <div className="surface max-w-2xl px-5 py-2">
            <p className="py-2 text-sm text-muted-foreground">
              Ore (e giorni), partendo dall&apos;ultima busta inserita. Un giorno vale{" "}
              {formatAmount(balance.dailyHours)} ore.
            </p>
            <PayslipComparison
              startMonth={balance.startMonth}
              ferie={balance.ferie}
              permesso={balance.permesso}
              dailyHours={balance.dailyHours}
            />
          </div>
        </section>
      )}
    </>
  );
}

// Unità accanto a un saldo in ore: "h · 4,4 gg".
function hoursUnit(hours: number, dailyHours: number) {
  return `h · ${formatAmount(hoursAsDays(hours, dailyHours))} gg`;
}
