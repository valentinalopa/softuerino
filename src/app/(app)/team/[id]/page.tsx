import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth/session";
import { ScopedMemberView } from "@/components/persone/ScopedMemberView";
import { isOidcConfigured, isSsoManaged } from "@/lib/auth/oidc";
import {
  balanceFigures,
  getLeaveBalance,
  outsideAllowance,
} from "@/lib/leave-balance";
import { formatToRecover } from "@/lib/leave-format";
import {
  assignableRoles,
  IMPERSONATABLE_ROLES,
  isAdminRole,
  type EmploymentType,
  type Role,
} from "@/lib/constants";
import { Badge } from "@/components/ui/badge";
import { ResponsabileBadge, UserLevelBadges } from "@/components/team/UserLevel";
import { managedDepartmentNames } from "@/lib/departments";
import { ActiveBadge } from "@/components/ActiveBadge";
import { EmptyLine, SectionTitle } from "@/components/SectionTitle";
import { EditTeamMemberForm } from "@/components/team/EditTeamMemberForm";
import { DeleteMemberButton } from "@/components/team/DeleteMemberButton";
import { LeaveRequestsTable } from "@/components/richieste/LeaveRequestsTable";
import { NewLeaveRequestDialog } from "@/components/NewLeaveRequestDialog";
import { getOpenRecoveryCredits, getRecoveryCreditsForUsers } from "@/lib/recovery-credits";
import { MemberBalances } from "@/components/team/MemberBalances";
import { SegmentedLinkTabs } from "@/components/SegmentedLinkTabs";
import { StartImpersonationButton } from "@/components/impersonation/StartImpersonationButton";
import { OreLogSection, type OreLogParams } from "@/components/ore/OreLogSection";
import { AttendanceSection } from "@/components/presenze/AttendanceSection";
import { Card, CardContent } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { getReport } from "@/lib/services/report";
import { ReportBody } from "@/components/panoramica/ReportBody";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Scheda membro" };

const TABS = ["profilo", "saldi", "richieste", "presenze", "ore", "report"] as const;

const TAB_LABELS: Record<(typeof TABS)[number], string> = {
  profilo: "Profilo",
  saldi: "Saldi",
  richieste: "Richieste",
  presenze: "Presenze",
  ore: "Ore",
  report: "Report",
};
type Tab = (typeof TABS)[number];

// Scheda persona: per gli admin è l'unico punto in cui consultare e gestire i
// dati di un'altra persona (profilo, saldi e recuperi, richieste, presenze,
// ore); gli altri vedono solo le schede consentite (ScopedMemberView). Le
// pagine /ore, /presenze e /richieste restano personali.
export default async function TeamMemberPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<OreLogParams & { tab?: string; month?: string }>;
}) {
  const currentUser = await requireUser();
  const { id } = await params;
  const { tab: tabParam, month: monthParam, ...oreParams } = await searchParams;
  // Chi non è admin vede solo le schede su cui ha permessi (Ruoli e permessi).
  if (!isAdminRole(currentUser.role)) {
    return (
      <ScopedMemberView viewer={currentUser} id={id} tabParam={tabParam} monthParam={monthParam} oreParams={oreParams} />
    );
  }
  const tab: Tab = TABS.includes(tabParam as Tab) ? (tabParam as Tab) : "profilo";

  const member = await prisma.user.findUnique({ where: { id } });
  if (!member) {
    notFound();
  }

  const managed = (await managedDepartmentNames([member.id])).get(member.id) ?? [];
  const basePath = `/team/${member.id}`;
  const tabHref = (t: Tab) => (t === "profilo" ? basePath : `${basePath}?tab=${t}`);

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        {/* Il link "torna a" sta sempre in alto a sinistra, sopra il titolo. */}
        <Link href="/team" className={buttonVariants({ variant: "ghost", size: "sm" })}>
          <ArrowLeft />
          Torna a Persone
        </Link>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1>{member.name}</h1>
              <UserLevelBadges role={member.role} departments={managed} />
              {/* Lo stato si mostra solo se la persona è disattivata. */}
              {!member.active && <ActiveBadge active={false} />}
            </div>
            <p className="text-sm text-muted-foreground">{member.email}</p>
          </div>
          {/* "Vedi come": solo verso membri attivi, mai verso admin o super admin. */}
          {member.active && IMPERSONATABLE_ROLES.includes(member.role) && (
            <StartImpersonationButton userId={member.id} userName={member.name} />
          )}
        </div>
      </div>

      <SegmentedLinkTabs
        items={TABS.map((t) => ({
          key: t,
          label: TAB_LABELS[t],
          href: tabHref(t),
          active: tab === t,
        }))}
      />

      {tab === "profilo" && (
        <ProfiloTab
          member={member}
          isSelf={member.id === currentUser.id}
          roles={assignableRoles(currentUser.role)}
        />
      )}

      {tab === "saldi" && (
        <SaldiTab
          memberId={member.id}
          employmentType={member.employmentType as EmploymentType}
          canEdit={currentUser.role === "super_admin"}
        />
      )}

      {tab === "ore" && (
        <OreLogSection
          nested
          userId={member.id}
          canEdit
          basePath={`${basePath}?tab=ore`}
          params={oreParams}
        />
      )}

      {tab === "presenze" && (
        <AttendanceSection
          userId={member.id}
          editable
          basePath={`${basePath}?tab=presenze`}
          monthParam={monthParam}
        />
      )}

      {tab === "richieste" && (
        <RichiesteTab
          memberId={member.id}
          employmentType={member.employmentType as EmploymentType}
          canDelete={currentUser.role === "super_admin"}
        />
      )}

      {tab === "report" && <ReportTab memberId={member.id} actorRole={currentUser.role} />}
    </div>
  );
}

// Report della persona: gli stessi dati e grafici di /panoramica, filtrati su
// di lei (ore per cliente negli ultimi 12 mesi, assenze dell'anno). Solo admin
// e super admin (la pagina è già riservata; getReport lo ricontrolla).
async function ReportTab({ memberId, actorRole }: { memberId: string; actorRole: string }) {
  const report = await getReport({ role: actorRole }, new Date(), memberId);
  return <ReportBody report={report} leaveTitle={`Assenze nel ${report.year}`} />;
}

async function ProfiloTab({
  member,
  isSelf,
  roles,
}: {
  member: {
    id: string;
    name: string;
    email: string;
    role: string;
    employmentType: string;
    active: boolean;
    oidcSubject: string | null;
    reportsTo: string;
  };
  isSelf: boolean;
  roles: readonly Role[];
}) {
  const departments = await prisma.userDepartment.findMany({
    where: { userId: member.id },
    include: { department: { select: { name: true } } },
    orderBy: { department: { name: "asc" } },
  });

  // Profilo come sezioni con titolo invece di tre card impilate: il form ha
  // il suo riquadro, l'eliminazione è separata in fondo con il bordo rosso.
  return (
    <div className="max-w-3xl space-y-6">
      <section aria-labelledby="reparti" className="space-y-3">
        <SectionTitle id="reparti">Reparti</SectionTitle>
        <div className="surface space-y-3 p-5">
          {departments.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {departments.map((d) =>
                d.isManager ? (
                  <ResponsabileBadge key={d.department.name} department={d.department.name} />
                ) : (
                  <Badge key={d.department.name} variant="neutral">
                    {d.department.name}
                  </Badge>
                )
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Nessun reparto.</p>
          )}
          {member.reportsTo && (
            <p className="text-sm">
              <span className="text-muted-foreground">Fa capo a</span>{" "}
              <span className="font-medium text-foreground">{member.reportsTo.split(",").join(", ")}</span>
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Organigramma gestito in Keycloak dall&apos;IT, aggiornato a ogni accesso.
          </p>
        </div>
      </section>

      <section aria-labelledby="info-personali" className="space-y-3">
        <SectionTitle id="info-personali">Informazioni personali</SectionTitle>
        {/* Un admin non modifica gli account dei super admin. */}
        {roles.includes(member.role as Role) ? (
          <div className="surface p-5">
            <EditTeamMemberForm
              user={member}
              isSelf={isSelf}
              roles={roles}
              ssoManaged={isSsoManaged(member)}
              ssoEnabled={isOidcConfigured()}
            />
          </div>
        ) : (
          <EmptyLine>Solo un super admin può modificare l&apos;account di un super admin.</EmptyLine>
        )}
      </section>

      {/* Mai il proprio account; un admin non elimina i super admin. */}
      {!isSelf && roles.includes(member.role as Role) && (
        <section
          aria-labelledby="elimina-account"
          className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-danger/30 bg-card p-5"
        >
          <div className="min-w-0 max-w-prose space-y-1">
            <h2 id="elimina-account" className="text-base leading-6">
              Elimina account
            </h2>
            <p className="text-sm text-muted-foreground">
              Cancella la persona con richieste, presenze, ore e partecipazioni agli eventi. Se ha
              solo smesso di lavorare con voi, meglio disattivarla.
            </p>
          </div>
          <DeleteMemberButton user={member} />
        </section>
      )}
    </div>
  );
}

async function SaldiTab({
  memberId,
  employmentType,
  canEdit,
}: {
  memberId: string;
  employmentType: EmploymentType;
  canEdit: boolean;
}) {
  const year = new Date().getFullYear();
  const [balance, creditsByUser] = await Promise.all([
    getLeaveBalance(memberId, employmentType, year),
    getRecoveryCreditsForUsers([memberId]),
  ]);
  const credits = creditsByUser.get(memberId) ?? [];

  return (
    <MemberBalances
      userId={memberId}
      year={year}
      balances={balanceFigures(balance)}
      hours={
        balance.kind === "dipendente"
          ? {
              dailyHours: balance.dailyHours,
              startMonth: balance.startMonth,
              ferie: balance.ferie,
              permesso: balance.permesso,
            }
          : undefined
      }
      toRecover={formatToRecover(credits)}
      recoveryCredits={credits}
      outsideAllowance={outsideAllowance(balance)}
      canEdit={canEdit}
    />
  );
}

async function RichiesteTab({
  memberId,
  employmentType,
  canDelete,
}: {
  memberId: string;
  employmentType: EmploymentType;
  canDelete: boolean;
}) {
  const [leaveRequests, recoveryCredits, balance, people] = await Promise.all([
    prisma.leaveRequest.findMany({
      where: { userId: memberId },
      include: { recoveryCredit: { select: { reason: true, amount: true, unit: true } } },
      orderBy: { startDate: "desc" },
    }),
    getOpenRecoveryCredits(memberId),
    getLeaveBalance(memberId, employmentType),
    // Chi si può taggare nella nota: tutti tranne la persona assente.
    prisma.user.findMany({
      where: { active: true, id: { not: memberId } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>Richieste e assenze</h2>
        <NewLeaveRequestDialog
          employmentType={employmentType}
          targetUserId={memberId}
          charges={balance.charges}
          recoveryCredits={recoveryCredits}
          people={people}
        />
      </div>
      <Card>
        <CardContent>
          <LeaveRequestsTable
            requests={leaveRequests}
            showActions
            canDelete={canDelete}
            emptyMessage="Nessuna richiesta ancora."
          />
        </CardContent>
      </Card>
    </div>
  );
}
