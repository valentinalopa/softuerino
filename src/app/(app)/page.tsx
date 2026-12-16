import Link from "next/link";
import { Clock3, Timer } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth/session";
import { getLeaveBalance, getPendingOverdrafts } from "@/lib/leave-balance";
import { peopleInScope } from "@/lib/permissions";
import { maskLeaveForViewer } from "@/lib/leave-privacy";
import { NotificationCard, TeamPendingItem } from "@/components/richieste/NotificationCard";
import { addDays, formatDayMonth, formatFullDateNoYear, formatTime, startOfDay } from "@/lib/calendar-utils";
import { buildAttendanceMap, dateKey, lookupAttendance } from "@/lib/attendance-utils";
import { isWorkingDay } from "@/lib/leave-days";
import { cn } from "@/lib/utils";
import { TONE_SOFT } from "@/lib/tones";
import {
  MISSING_BALANCE_TEXT,
  formatAmount,
  formatHourlySlot,
  formatWhen,
  hourBalanceDetail,
  hoursAsDays,
} from "@/lib/leave-format";
import { eventTypeStyle } from "@/components/calendar/types";
import { LEAVE_TYPE_LABELS, EVENT_TYPE_LABELS, PARTITA_IVA_ASSENZE_DAYS_PER_YEAR, canDecideOwnLeave, isAdminRole, SENSITIVE_LEAVE_TYPES } from "@/lib/constants";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyLine, SectionTitle } from "@/components/SectionTitle";
import { BalanceStat, BalanceStrip } from "@/components/saldi/BalanceStrip";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Oggi" };

// Quanti giorni indietro guardare per le ore non registrate.
const HOURS_LOOKBACK_DAYS = 14;
// Quante richieste da approvare mostrare: il resto è in Richieste.
const PENDING_PREVIEW = 5;

export default async function Home() {
  const user = await requireUser();
  // Home di tutti: prima le cose da fare (approvazioni, ore da registrare),
  // poi saldi, chi manca oggi e i prossimi impegni. Grafici ed esportazioni
  // stanno in Report.
  // Giorni lavorativi recenti (oggi escluso) da controllare nel log ore.
  const today = startOfDay(new Date());
  // Da approvare: admin tutte tranne le proprie, gli altri quelle delle
  // persone su cui hanno il permesso.
  const isAdmin = isAdminRole(user.role);
  const approveScope = isAdmin ? "all" : await peopleInScope(user, "approvare");
  const canApprove = approveScope === "all" || approveScope.length > 0;
  const pendingWhere = {
    status: "pending",
    // Malattia e 104 li decide solo un admin.
    ...(isAdminRole(user.role) ? {} : { type: { notIn: [...SENSITIVE_LEAVE_TYPES] } }),
    user:
      approveScope === "all"
        ? canDecideOwnLeave(user.role) ? {} : { id: { not: user.id } }
        : { id: { in: approveScope as string[] } },
  };
  const hoursFrom = addDays(today, -HOURS_LOOKBACK_DAYS);
  const [balance, pendingRequests, upcomingEvents, recentEntries, recentLeaves, toApprove, toApproveCount, absentToday, notWorkedDays] = await Promise.all([
    getLeaveBalance(user.id, user.employmentType as "dipendente" | "partita_iva"),
    prisma.leaveRequest.findMany({
      where: { status: "pending", userId: user.id },
      orderBy: { startDate: "asc" },
      take: 5,
    }),
    // Solo gli eventi in cui la persona c'è (o che ha creato), non tutto il
    // calendario aziendale.
    prisma.calendarEvent.findMany({
      where: {
        startAt: { gte: new Date() },
        OR: [{ participants: { some: { userId: user.id } } }, { createdById: user.id }],
      },
      orderBy: { startAt: "asc" },
      take: 5,
    }),
    prisma.timeEntry.findMany({
      where: { userId: user.id, date: { gte: hoursFrom, lt: today } },
      select: { date: true },
    }),
    prisma.leaveRequest.findMany({
      where: {
        userId: user.id,
        status: { in: ["approved", "registrata"] },
        startDate: { lt: today },
        endDate: { gte: hoursFrom },
      },
      select: {
        userId: true,
        type: true,
        status: true,
        startDate: true,
        endDate: true,
        hours: true,
        startTime: true,
        endTime: true,
      },
    }),
    canApprove
      ? prisma.leaveRequest.findMany({
          where: pendingWhere,
          include: {
            user: { select: { name: true, employmentType: true } },
            recoveryCredit: { select: { reason: true, amount: true, unit: true } },
          },
          orderBy: { startDate: "asc" },
          take: PENDING_PREVIEW,
        })
      : Promise.resolve([]),
    canApprove ? prisma.leaveRequest.count({ where: pendingWhere }) : Promise.resolve(0),
    // Assenze confermate che toccano oggi, di tutto il team.
    prisma.leaveRequest.findMany({
      where: {
        status: { in: ["approved", "registrata"] },
        startDate: { lte: today },
        endDate: { gte: today },
        user: { active: true },
      },
      include: { user: { select: { name: true } } },
      orderBy: { user: { name: "asc" } },
    }),
    // Giornate segnate "non ho lavorato" nel log ore.
    prisma.dayNotWorked.findMany({
      where: { userId: user.id, date: { gte: hoursFrom, lt: today } },
      select: { date: true },
    }),
  ]);
  const overdrafts = await getPendingOverdrafts(toApprove);
  // La malattia resta riservata (a chi non è admin arriva come assenza);
  // una chiusura aziendale è una riga per persona: basta dirla una volta.
  const absentRows = absentToday.map((leave) => maskLeaveForViewer(leave, user));
  const closureToday = absentRows.some((leave) => leave.type === "chiusura");
  const absentPeople = absentRows.filter((leave) => leave.type !== "chiusura");

  // Stesso criterio del log ore: giorni lavorativi senza ore, senza
  // un'assenza a giornata intera e non segnati "non ho lavorato".
  const logged = new Set([...recentEntries, ...notWorkedDays].map((e) => dateKey(e.date)));
  const absences = buildAttendanceMap({ leaveRequests: recentLeaves, presenceEntries: [] });
  const missingDays = Array.from({ length: HOURS_LOOKBACK_DAYS }, (_, i) => addDays(hoursFrom, i)).filter(
    (day) =>
      isWorkingDay(day) && !logged.has(dateKey(day)) && !lookupAttendance(absences, user.id, day)?.leave
  );
  const statCount = balance.kind === "assenze" ? 2 : 4;
  const firstName = user.name.split(" ")[0];
  const hasTodo = toApproveCount > 0 || missingDays.length > 0;

  // Gerarchia della pagina: prima ciò che chiede un'azione (approvazioni, ore
  // da registrare), poi i saldi in un'unica striscia, infine le liste
  // informative senza riquadro, con gli stati vuoti ridotti a una riga.
  return (
    <div className="space-y-8">
      <header>
        <p className="text-sm font-medium text-muted-foreground first-letter:uppercase">
          {formatFullDateNoYear(today)}
        </p>
        <h1>Ciao {firstName}</h1>
      </header>

      {hasTodo && (
        <section aria-labelledby="da-fare" className="space-y-3">
          <SectionTitle id="da-fare">Da fare</SectionTitle>
          {missingDays.length > 0 && <MissingHoursBanner missingDays={missingDays} />}
          {toApproveCount > 0 && (
            <NotificationCard
              icon={Clock3}
              title={`${toApproveCount} richiest${toApproveCount === 1 ? "a" : "e"} da approvare`}
            >
              {toApprove.map((request) => (
                <TeamPendingItem
                  key={request.id}
                  request={maskLeaveForViewer(request, user)}
                  overdraft={overdrafts.get(request.id)}
                />
              ))}
              <li className="pt-2.5">
                <Link href="/richieste?vista=da-approvare" className="-my-1.5 inline-block py-1.5 text-sm font-medium text-primary-soft-foreground hover:underline">
                  {toApproveCount > PENDING_PREVIEW ? `Vedi tutte (${toApproveCount})` : "Vai a Da approvare"}
                </Link>
              </li>
            </NotificationCard>
          )}
        </section>
      )}

      <section aria-labelledby="saldi" className="space-y-3">
        <SectionTitle id="saldi" action={{ href: "/richieste", label: "Dettaglio saldi" }}>
          I tuoi saldi
        </SectionTitle>
        <BalanceStrip count={statCount}>
          {balance.kind === "assenze" ? (
            <BalanceStat
              label="Assenze rimanenti"
              value={formatAmount(balance.assenzeRemaining)}
              unit="gg"
              negative={balance.assenzeRemaining < 0}
              sub={`su ${formatAmount(PARTITA_IVA_ASSENZE_DAYS_PER_YEAR)} l'anno`}
              href="/richieste"
            />
          ) : (
            <>
              <HourStat
                label="Ferie"
                value={balance.ferie?.remaining ?? null}
                dailyHours={balance.dailyHours}
                sub={balance.ferie ? hourBalanceDetail(balance.ferie, balance.dailyHours) : MISSING_BALANCE_TEXT}
              />
              <HourStat
                label="Permessi ROL"
                value={balance.permesso?.remaining ?? null}
                dailyHours={balance.dailyHours}
                sub={balance.permesso ? hourBalanceDetail(balance.permesso, balance.dailyHours) : MISSING_BALANCE_TEXT}
              />
              <BalanceStat
                label="Malattia quest'anno"
                value={formatAmount(balance.malattiaDaysRegistered)}
                unit="gg"
                sub="nessun tetto"
                href="/richieste"
              />
            </>
          )}
          <BalanceStat
            label="Ore"
            value={missingDays.length > 0 ? String(missingDays.length) : "In pari"}
            unit={missingDays.length > 0 ? "da registrare" : undefined}
            danger={missingDays.length > 0}
            sub={
              missingDays.length > 0
                ? `giorni lavorativi dal ${formatDayMonth(missingDays[0])}`
                : "nessun giorno da registrare"
            }
            href={missingDays.length > 0 ? `/ore?date=${dateKey(missingDays[0])}` : "/ore"}
          />
        </BalanceStrip>
      </section>

      <div className="grid grid-cols-1 gap-x-10 gap-y-8 md:grid-cols-2 xl:grid-cols-3">
        <section aria-labelledby="assenti-oggi" className="space-y-3">
          <SectionTitle id="assenti-oggi" action={{ href: "/calendario?vista=team", label: "Presenze del team" }}>
            Assenti oggi
          </SectionTitle>
          {closureToday || absentPeople.length > 0 ? (
            <ul className="divide-y divide-border-subtle text-sm">
              {closureToday && <li className="py-2.5 font-medium first:pt-0">Chiusura aziendale</li>}
              {absentPeople.map((leave) => (
                <li key={leave.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0">
                  <span className="truncate font-medium text-foreground">{leave.user.name}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {LEAVE_TYPE_LABELS[leave.type as keyof typeof LEAVE_TYPE_LABELS] ?? leave.type}
                    {leave.hours ? ` · ${formatHourlySlot({ ...leave, hours: leave.hours })}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyLine>C&apos;è tutto il team.</EmptyLine>
          )}
        </section>

        <section aria-labelledby="in-attesa" className="space-y-3">
          <SectionTitle id="in-attesa" action={{ href: "/richieste", label: "Vedi tutte" }}>
            Le tue richieste in attesa
          </SectionTitle>
          {pendingRequests.length > 0 ? (
            <ul className="divide-y divide-border-subtle text-sm">
              {pendingRequests.map((request) => (
                <li key={request.id} className="py-2.5 first:pt-0">
                  <Link href="/richieste" className="flex items-center justify-between gap-3 hover:underline">
                    <span className="font-medium text-foreground">
                      {LEAVE_TYPE_LABELS[request.type as keyof typeof LEAVE_TYPE_LABELS] ?? request.type}
                    </span>
                    <span className="text-muted-foreground">{formatWhen(request)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyLine>Nessuna richiesta in attesa.</EmptyLine>
          )}
        </section>

        <section aria-labelledby="impegni" className="space-y-3">
          <SectionTitle id="impegni" action={{ href: "/calendario", label: "Calendario" }}>
            Prossimi impegni
          </SectionTitle>
          {upcomingEvents.length > 0 ? (
            <ul className="divide-y divide-border-subtle text-sm">
              {upcomingEvents.map((event) => (
                <li key={event.id} className="py-2.5 first:pt-0">
                  <Link href={`/calendario?evento=${event.id}`} className="group flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground group-hover:underline">{event.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDayMonth(event.startAt)} · {formatTime(event.startAt)}
                      </p>
                    </div>
                    <Badge variant={eventTypeStyle(event.type).tone}>
                      {EVENT_TYPE_LABELS[event.type as keyof typeof EVENT_TYPE_LABELS] ?? event.type}
                    </Badge>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyLine>Nessun impegno in programma.</EmptyLine>
          )}
        </section>
      </div>
    </div>
  );
}

// Ore non registrate negli ultimi giorni lavorativi: è un'azione da fare,
// quindi sta in cima con il pulsante che porta al primo giorno mancante.
function MissingHoursBanner({ missingDays }: { missingDays: Date[] }) {
  const first = missingDays[0];
  const count = missingDays.length;
  return (
    <div className="surface flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-l-4 border-l-danger p-4">
      <div className="flex items-center gap-3">
        <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full", TONE_SOFT.danger)}>
          <Timer className="size-4" aria-hidden />
        </span>
        <div>
          <p className="font-semibold text-foreground">
            {count} {count === 1 ? "giorno" : "giorni"} senza ore registrate
          </p>
          <p className="text-sm text-muted-foreground">Il primo è {formatFullDateNoYear(first)}.</p>
        </div>
      </div>
      {/* Più giorni arretrati: la vista settimana li recupera insieme. */}
      <Link
        href={count > 1 ? `/ore?view=week&week=${dateKey(first)}` : `/ore?date=${dateKey(first)}`}
        className={buttonVariants({ size: "sm" })}
      >
        Registra le ore
      </Link>
    </div>
  );
}

// Saldo in ore: accanto il numero anche in giorni; null = non impostato.
function HourStat({
  label,
  value,
  dailyHours,
  sub,
}: {
  label: string;
  value: number | null;
  dailyHours: number;
  sub: string;
}) {
  return (
    <BalanceStat
      label={label}
      value={value === null ? "—" : formatAmount(value)}
      unit={value === null ? undefined : `h · ${formatAmount(hoursAsDays(value, dailyHours))} gg`}
      negative={value !== null && value < 0}
      sub={sub}
      href="/richieste"
    />
  );
}
