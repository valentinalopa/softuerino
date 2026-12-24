import Link from "next/link";
import { TONE_DOT } from "@/lib/tones";
import { ChevronLeft, ChevronRight, Pencil } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { appendQuery, cn } from "@/lib/utils";
import { addDays, formatFullDateNoYear, formatWeekRange, shortDayLabel, startOfDay, startOfWeek } from "@/lib/calendar-utils";
import { buildAttendanceMap, dateKey, lookupAttendance } from "@/lib/attendance-utils";
import { isHoliday } from "@/lib/leave-days";
import { formatHourlySlot } from "@/lib/leave-format";
import { LEAVE_TYPE_LABELS } from "@/lib/constants";
import { clientLabel, loggableClientsWhere, sortClientsByParent } from "@/lib/clients";
import { parseDateParam, buildMonthlySummary, formatHours } from "@/lib/ore-utils";
import { SegmentedLinkTabs } from "@/components/SegmentedLinkTabs";
import { DayStrip } from "@/components/ore/DayStrip";
import { DailyHoursForm } from "@/components/ore/DailyHoursForm";
import { WeeklyHoursForm, type WeekDayColumn } from "@/components/ore/WeeklyHoursForm";
import { DayNotWorkedToggle } from "@/components/ore/DayNotWorkedToggle";
import { LoggedHoursSummary } from "@/components/ore/LoggedHoursSummary";
import { MonthlySummaryTable } from "@/components/ore/MonthlySummaryTable";
import { Card, CardContent } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

const WINDOW_SIZE = 10;
// Finestra dei "usati di recente" nel form delle ore.
const RECENT_DAYS = 30;

export type OreLogParams = {
  view?: string;
  date?: string;
  window?: string;
  edit?: string;
  week?: string;
};

// Log ore di un singolo utente (vista giornaliera + report mensile). Usato sia
// da /ore (il proprio) sia dalla scheda membro in /team/[id] (quello altrui,
// per gli admin): stessa vista, nessuna duplicazione.
export async function OreLogSection({
  userId,
  canEdit,
  basePath,
  params,
  nested = false,
}: {
  userId: string;
  // Chi può modificare una giornata già registrata (solo admin).
  canEdit: boolean;
  // Pagina che ospita la sezione (es. "/ore" o "/team/abc?tab=ore").
  basePath: string;
  params: OreLogParams;
  // Nella scheda membro, sotto le tab della scheda.
  nested?: boolean;
}) {
  const view = params.view === "summary" || params.view === "week" ? params.view : "day";

  return (
    <div className="space-y-4">
      <SegmentedLinkTabs
        level={nested ? "secondary" : "primary"}
        items={[
          {
            key: "day",
            label: "Giornaliera",
            href: appendQuery(basePath, { view: "day" }),
            active: view === "day",
          },
          {
            key: "week",
            label: "Settimana",
            href: appendQuery(basePath, { view: "week" }),
            active: view === "week",
          },
          {
            key: "summary",
            label: "Riepilogativa",
            href: appendQuery(basePath, { view: "summary" }),
            active: view === "summary",
          },
        ]}
      />

      {view === "summary" ? (
        <SummaryView userId={userId} />
      ) : view === "week" ? (
        <WeekView userId={userId} canEdit={canEdit} basePath={basePath} weekParam={params.week} />
      ) : (
        <DailyView
          userId={userId}
          canEdit={canEdit}
          basePath={basePath}
          dateParam={params.date}
          windowParam={params.window}
          editParam={params.edit}
        />
      )}
    </div>
  );
}

// Vista settimana: clienti × giorni da lunedì a venerdì, per recuperare più
// giornate arretrate insieme. Le giornate già registrate restano in sola
// lettura (le corregge un admin), quelle future non si compilano.
async function WeekView({
  userId,
  canEdit,
  basePath,
  weekParam,
}: {
  userId: string;
  canEdit: boolean;
  basePath: string;
  weekParam?: string;
}) {
  const today = startOfDay(new Date());
  const weekStart = startOfWeek(parseDateParam(weekParam) ?? today);
  const weekEnd = addDays(weekStart, 7);
  const workDays = Array.from({ length: 5 }, (_, i) => addDays(weekStart, i));

  const [activeClients, weekEntries, leaveRequests, recentEntries, notWorked] = await Promise.all([
    prisma.client.findMany({
      where: loggableClientsWhere(userId),
      select: { id: true, name: true, parent: { select: { name: true } } },
    }),
    prisma.timeEntry.findMany({
      where: { userId, date: { gte: weekStart, lt: weekEnd } },
      include: { client: { select: { id: true, name: true, parent: { select: { name: true } } } } },
    }),
    prisma.leaveRequest.findMany({
      where: { userId, status: { in: ["approved", "registrata"] }, startDate: { lt: weekEnd }, endDate: { gte: weekStart } },
      select: { userId: true, type: true, status: true, startDate: true, endDate: true, hours: true, startTime: true, endTime: true },
    }),
    prisma.timeEntry.groupBy({
      by: ["clientId"],
      where: { userId, date: { gte: addDays(today, -RECENT_DAYS) } },
    }),
    prisma.dayNotWorked.findMany({
      where: { userId, date: { gte: weekStart, lt: weekEnd } },
      select: { date: true },
    }),
  ]);

  const absences = buildAttendanceMap({ leaveRequests, presenceEntries: [] });
  const notWorkedKeys = new Set(notWorked.map((d) => dateKey(d.date)));
  const existingHours: Record<string, Record<string, number>> = {};
  for (const e of weekEntries) {
    const key = dateKey(e.date);
    existingHours[key] = { ...existingHours[key], [e.clientId]: e.hours };
  }

  const columns: WeekDayColumn[] = workDays.map((day) => {
    const key = dateKey(day);
    const logged = Boolean(existingHours[key]);
    const leave = lookupAttendance(absences, userId, day)?.leave;
    const note = logged
      ? "Registrata"
      : leave
        ? LEAVE_TYPE_LABELS[leave.type]
        : notWorkedKeys.has(key)
          ? "Non lavorato"
          : isHoliday(day)
            ? "Festività"
            : day > today
              ? undefined
              : "Da fare";
    return {
      key,
      weekday: shortDayLabel(day),
      dayNumber: day.getDate(),
      editable: day <= today && (!logged || canEdit),
      note: logged && canEdit ? "Registrata" : note,
      isToday: key === dateKey(today),
    };
  });

  // Anche i clienti disattivati con ore nella settimana: senza la loro riga
  // un salvataggio cancellerebbe quelle ore in silenzio.
  const inactiveWithEntries = weekEntries
    .filter((e) => !activeClients.some((c) => c.id === e.clientId))
    .map((e) => e.client)
    .filter((c, i, all) => all.findIndex((x) => x.id === c.id) === i);
  const formClients = sortClientsByParent([...activeClients, ...inactiveWithEntries]).map((c) => ({
    id: c.id,
    name: clientLabel(c),
  }));

  const weekHref = (d: Date) => appendQuery(basePath, { view: "week", week: dateKey(d) });
  const isCurrentWeek = dateKey(weekStart) === dateKey(startOfWeek(today));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="first-letter:uppercase">{formatWeekRange(weekStart)}</h2>
        <div className="flex items-center gap-1">
          {!isCurrentWeek && (
            <Link href={weekHref(today)} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              Questa settimana
            </Link>
          )}
          <Link
            href={weekHref(addDays(weekStart, -7))}
            aria-label="Settimana precedente"
            className={buttonVariants({ variant: "outline", size: "icon-sm" })}
          >
            <ChevronLeft />
          </Link>
          <Link
            href={weekHref(addDays(weekStart, 7))}
            aria-label="Settimana successiva"
            className={buttonVariants({ variant: "outline", size: "icon-sm" })}
          >
            <ChevronRight />
          </Link>
        </div>
      </div>
      <WeeklyHoursForm
        key={`${dateKey(weekStart)}-${userId}-${weekEntries.length}`}
        userId={userId}
        days={columns}
        clients={formClients}
        recentClientIds={recentEntries.map((e) => e.clientId)}
        existingHours={existingHours}
      />
      <p className="surface px-4 py-3 text-sm text-muted-foreground">
        {canEdit
          ? "Weekend e giornate non lavorate si segnano dalla vista giornaliera."
          : "Le giornate già registrate sono in sola lettura. Weekend e giornate non lavorate si segnano dalla vista giornaliera."}
      </p>
    </div>
  );
}

// Il report mostra gli ultimi 24 mesi: senza un limite la query crescerebbe
// per sempre (migliaia di righe lette per calcolare pochi totali).
const SUMMARY_MONTHS_BACK = 24;

async function SummaryView({ userId }: { userId: string }) {
  const now = new Date();
  const summaryStart = new Date(
    now.getFullYear(),
    now.getMonth() - (SUMMARY_MONTHS_BACK - 1),
    1
  );

  const entries = await prisma.timeEntry.findMany({
    where: { userId, date: { gte: summaryStart } },
    select: { date: true, hours: true },
  });

  const rows = buildMonthlySummary(entries);

  return (
    <div className="space-y-3">
      <h2>Report mensile ore</h2>
      <Card>
        <CardContent>
          <MonthlySummaryTable rows={rows} />
        </CardContent>
      </Card>
    </div>
  );
}

async function DailyView({
  userId,
  canEdit,
  basePath,
  dateParam,
  windowParam,
  editParam,
}: {
  userId: string;
  canEdit: boolean;
  basePath: string;
  dateParam?: string;
  windowParam?: string;
  editParam?: string;
}) {
  const selectedDate = parseDateParam(dateParam) ?? startOfDay(new Date());
  const selectedKey = dateKey(selectedDate);

  const windowStart =
    parseDateParam(windowParam) ?? addDays(selectedDate, -(WINDOW_SIZE - 1));
  const windowKey = dateKey(windowStart);
  const windowDays = Array.from({ length: WINDOW_SIZE }, (_, i) =>
    addDays(windowStart, i)
  );
  const windowEnd = addDays(windowStart, WINDOW_SIZE);
  // Il giorno selezionato può stare fuori dalla finestra (frecce della strip).
  const leavesFrom = selectedDate < windowStart ? selectedDate : windowStart;
  const selectedEnd = addDays(selectedDate, 1);
  const leavesTo = selectedEnd > windowEnd ? selectedEnd : windowEnd;

  const [activeClients, dayEntries, windowEntries, leaveRequests, recentEntries, notWorked] = await Promise.all([
    // Le voci riservate (es. "Organizzazione IT") solo a chi è indicato.
    prisma.client.findMany({
      where: loggableClientsWhere(userId),
      select: { id: true, name: true, parent: { select: { name: true } } },
    }),
    prisma.timeEntry.findMany({
      where: {
        userId,
        date: { gte: selectedDate, lt: addDays(selectedDate, 1) },
      },
      include: { client: { select: { id: true, name: true, parent: { select: { name: true } } } } },
    }),
    prisma.timeEntry.findMany({
      where: { userId, date: { gte: windowStart, lt: windowEnd } },
      select: { date: true },
    }),
    // Solo assenze confermate: una richiesta in attesa non toglie il giorno
    // da quelli da registrare.
    prisma.leaveRequest.findMany({
      where: {
        userId,
        status: { in: ["approved", "registrata"] },
        startDate: { lt: leavesTo },
        endDate: { gte: leavesFrom },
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
    // Clienti usati nelle ultime settimane: in cima al form.
    prisma.timeEntry.groupBy({
      by: ["clientId"],
      where: { userId, date: { gte: addDays(startOfDay(new Date()), -RECENT_DAYS) } },
    }),
    // Giornate segnate "non ho lavorato" (finestra e giorno selezionato).
    prisma.dayNotWorked.findMany({
      where: { userId, date: { gte: leavesFrom, lt: leavesTo } },
      select: { date: true },
    }),
  ]);
  const notWorkedKeys = new Set(notWorked.map((d) => dateKey(d.date)));

  // Ultima giornata registrata prima di questa: il form la propone da copiare
  // (quasi sempre si lavora sugli stessi clienti). Solo per un giorno nuovo.
  const lastLogged =
    dayEntries.length === 0
      ? await prisma.timeEntry.findFirst({
          where: { userId, date: { lt: selectedDate } },
          orderBy: { date: "desc" },
          select: { date: true },
        })
      : null;
  const previousEntries = lastLogged
    ? await prisma.timeEntry.findMany({
        where: { userId, date: { gte: startOfDay(lastLogged.date), lt: addDays(startOfDay(lastLogged.date), 1) } },
        select: { clientId: true, hours: true },
      })
    : [];

  // Giorni da non registrare oltre ai weekend: feste comandate e assenze a
  // giornata intera. Un permesso a ore no: il resto della giornata si lavora.
  const absences = buildAttendanceMap({ leaveRequests, presenceEntries: [] });
  const absentKeys = new Set([
    ...windowDays.filter((day) => lookupAttendance(absences, userId, day)?.leave).map(dateKey),
    ...notWorkedKeys,
  ]);
  const selectedNotWorked = notWorkedKeys.has(selectedKey);
  const selectedAbsence = lookupAttendance(absences, userId, selectedDate);
  const weekend = selectedDate.getDay() === 0 || selectedDate.getDay() === 6;
  const restLabel = selectedAbsence?.leave
    ? LEAVE_TYPE_LABELS[selectedAbsence.leave.type]
    : selectedNotWorked
      ? "Non lavorato"
      : weekend
      ? "Weekend"
      : isHoliday(selectedDate)
        ? "Festività"
        : null;
  const hourlyLeave = selectedAbsence?.hourly;

  // In modifica il form include anche i clienti disattivati che hanno già ore
  // quel giorno: il salvataggio sostituisce l'intera giornata e senza queste
  // righe le loro ore sparirebbero in silenzio.
  // Le voci compaiono come "Cliente › Voce", subito sotto il loro cliente.
  const inactiveWithEntries = dayEntries
    .filter((e) => !activeClients.some((c) => c.id === e.clientId))
    .map((e) => e.client);
  const formClients = sortClientsByParent([...activeClients, ...inactiveWithEntries]).map((c) => ({
    id: c.id,
    name: clientLabel(c),
  }));

  const loggedKeys = new Set(windowEntries.map((e) => dateKey(e.date)));
  const hoursByClient = Object.fromEntries(
    dayEntries.map((e) => [e.clientId, e.hours])
  );
  const totalLogged = dayEntries.reduce((sum, e) => sum + e.hours, 0);
  const alreadyLogged = dayEntries.length > 0;
  const editing = alreadyLogged && canEdit && editParam === "1";

  const dayHref = appendQuery(basePath, {
    date: selectedKey,
    window: windowKey,
  });

  return (
    <div className="space-y-6">
      <DayStrip
        days={windowDays}
        selectedKey={selectedKey}
        windowKey={windowKey}
        loggedKeys={loggedKeys}
        absentKeys={absentKeys}
        basePath={basePath}
        prevHref={appendQuery(basePath, {
          date: selectedKey,
          window: dateKey(addDays(windowStart, -WINDOW_SIZE)),
        })}
        nextHref={appendQuery(basePath, {
          date: selectedKey,
          window: dateKey(addDays(windowStart, WINDOW_SIZE)),
        })}
      />

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="first-letter:uppercase">{formatFullDateNoYear(selectedDate)}</h2>
        <Badge variant={alreadyLogged ? "success" : restLabel ? "neutral" : "danger"}>
          {alreadyLogged
            ? `Registrate ${formatHours(totalLogged)}h`
            : (restLabel ?? "Da registrare")}
        </Badge>
      </div>

      {/* Il form prende la colonna larga; a destra (sotto su telefono, sopra
          il form) il contesto della giornata: "non ho lavorato", avvisi e
          legenda della strip. */}
      <div className="grid gap-x-10 gap-y-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <aside className="space-y-3 lg:order-last">
          {/* Solo nei giorni lavorativi senza ore né assenze a giornata intera. */}
          {!alreadyLogged && (!restLabel || selectedNotWorked) && (
            <DayNotWorkedToggle
              key={`${selectedKey}-${userId}-${selectedNotWorked}`}
              userId={userId}
              dateValue={selectedKey}
              isToday={selectedKey === dateKey(new Date())}
              checked={selectedNotWorked}
            />
          )}
          {!alreadyLogged && restLabel && !selectedNotWorked && (
            <p className="surface px-4 py-3 text-sm text-muted-foreground">
              Giornata da non registrare: se si è lavorato comunque, le ore si possono segnare qui.
            </p>
          )}
          {hourlyLeave && (
            <p className="surface px-4 py-3 text-sm text-muted-foreground">
              {LEAVE_TYPE_LABELS[hourlyLeave.type]} {formatHourlySlot(hourlyLeave)}: vanno registrate
              le ore lavorate nel resto della giornata.
            </p>
          )}
          {editing && (
            <p className="surface px-4 py-3 text-sm text-muted-foreground">
              Azzera tutte le ore e salva per eliminare l&apos;intera giornata.
            </p>
          )}
          <StripLegend />
        </aside>

        <div className="min-w-0 space-y-3">
          {alreadyLogged && !editing ? (
            <>
              <LoggedHoursSummary
                entries={sortClientsByParent(dayEntries.map((e) => ({ ...e.client, hours: e.hours }))).map((e) => ({
                  clientName: clientLabel(e),
                  hours: e.hours,
                }))}
              />
              {canEdit && (
                <div className="flex justify-end">
                  <Link
                    href={appendQuery(dayHref, { edit: "1" })}
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    <Pencil />
                    Modifica
                  </Link>
                </div>
              )}
            </>
          ) : (
            <DailyHoursForm
              key={`${selectedKey}-${userId}`}
              dateValue={selectedKey}
              userId={userId}
              clients={formClients}
              recentClientIds={recentEntries.map((e) => e.clientId)}
              existingHours={hoursByClient}
              previousDay={
                lastLogged && previousEntries.length > 0
                  ? {
                      label: formatFullDateNoYear(lastLogged.date),
                      hours: Object.fromEntries(previousEntries.map((e) => [e.clientId, e.hours])),
                    }
                  : undefined
              }
              doneHref={editing ? dayHref : undefined}
              cancelHref={editing ? dayHref : undefined}
            />
          )}
        </div>
      </div>
    </div>
  );
}

// Cosa vogliono dire i pallini della strip dei giorni.
function StripLegend() {
  const items = [
    { label: "Registrato", dot: TONE_DOT.success },
    { label: "Da registrare", dot: TONE_DOT.danger },
    { label: "Da non registrare o futuro", dot: "bg-muted-foreground/30" },
  ];
  return (
    <ul className="surface hidden space-y-1.5 px-4 py-3 text-xs text-muted-foreground lg:block">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-2">
          <span className={cn("size-1.5 rounded-full", item.dot)} aria-hidden />
          {item.label}
        </li>
      ))}
    </ul>
  );
}
