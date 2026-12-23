import { countedLeaveDays } from "@/lib/leave-days";

export type LeaveRequestRow = {
  id: string;
  userId?: string;
  type: string;
  startDate: Date;
  endDate: Date;
  hours: number | null;
  startTime?: string | null;
  endTime?: string | null;
  status: string;
  note?: string | null;
  // Nota di chi ha approvato/rifiutato (F6 T1b), visibile al richiedente.
  decisionNote?: string | null;
  createdAt: Date;
  user?: { name: string };
  // Solo per i recuperi collegati a un recupero da fare.
  recoveryCreditId?: string | null;
  recoveryCredit?: RecoveryCreditRef | null;
};

export type RecoveryCreditRef = { reason: string; amount: number; unit: string };

// Numeri all'italiana (2,5), senza decimali inutili: saldi, ore, giorni.
export function formatAmount(value: number) {
  return value.toLocaleString("it-IT", { maximumFractionDigits: 2, useGrouping: false });
}

// "Trasferta Milano (2 gg)": cosa sta recuperando una richiesta di recupero.
export function formatRecoveryCredit(credit: RecoveryCreditRef) {
  return `${credit.reason} (${formatAmount(credit.amount)} ${credit.unit === "ore" ? "h" : "gg"})`;
}

export function formatDate(date: Date) {
  return new Intl.DateTimeFormat("it-IT", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

export function formatRange(start: Date, end: Date) {
  return `${formatDate(start)} → ${formatDate(end)}`;
}

type DatedRequest = {
  startDate: Date;
  endDate: Date;
  hours: number | null;
  startTime?: string | null;
  endTime?: string | null;
};

// Periodo di una richiesta: le richieste a ore stanno in un giorno solo, la
// data basta (la fascia è nella durata).
export function formatPeriod(request: DatedRequest) {
  return request.hours !== null
    ? formatDate(request.startDate)
    : formatRange(request.startDate, request.endDate);
}

// Quando, in una riga sola (richieste in attesa): data e fascia per quelle a ore.
export function formatWhen(request: DatedRequest) {
  if (request.hours === null) return formatRange(request.startDate, request.endDate);
  return `${formatDate(request.startDate)} · ${formatHourlySlot({ ...request, hours: request.hours })}`;
}

// Fascia oraria di una richiesta a ore ("09:00–11:00"), o null se manca
// (richieste a giornata, o a ore create prima che si salvasse la fascia).
export function formatTimeRange(request: { startTime?: string | null; endTime?: string | null }) {
  if (!request.startTime || !request.endTime) return null;
  return `${request.startTime}–${request.endTime}`;
}

// Etichetta corta per i calendari: la fascia se c'è, altrimenti le ore.
export function formatHourlySlot(request: {
  hours: number;
  startTime?: string | null;
  endTime?: string | null;
}) {
  return formatTimeRange(request) ?? `${formatAmount(request.hours)}h`;
}

// Durata in ore tra due orari "HH:MM" della stessa giornata, o null se non
// validi o se la fine non segue l'inizio.
export function hoursBetween(startTime: string, endTime: string) {
  const toMinutes = (time: string) => {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  };
  const start = toMinutes(startTime);
  const end = toMinutes(endTime);
  if (start === null || end === null || end <= start) return null;
  return Math.round(((end - start) / 60) * 100) / 100;
}

export function formatDuration(request: LeaveRequestRow) {
  // A ore (permesso, recupero a ore): hours è valorizzato solo in quel caso.
  if (request.hours !== null) {
    const range = formatTimeRange(request);
    const hours = `${formatAmount(request.hours)} ore`;
    return range ? `${range} (${hours})` : hours;
  }
  // Stessa convenzione del saldo (weekend e feste comandate esclusi), così la durata mostrata
  // coincide con i giorni effettivamente scalati.
  return `${countedLeaveDays(request.startDate, request.endDate)} gg`;
}

// Quanto resta da recuperare (recuperi non fatti), separato per unità:
// "2 gg · 4 h", oppure "" se non c'è nulla.
export function formatToRecover(
  credits: { status: string; unit: string; amount: number; used: number }[]
) {
  const totals = { giorni: 0, ore: 0 };
  for (const credit of credits) {
    if (credit.status === "fatto") continue;
    totals[credit.unit === "ore" ? "ore" : "giorni"] += Math.max(credit.amount - credit.used, 0);
  }
  const parts = [];
  if (totals.giorni > 0) parts.push(`${formatAmount(totals.giorni)} gg`);
  if (totals.ore > 0) parts.push(`${formatAmount(totals.ore)} h`);
  return parts.join(" · ");
}

// Ore espresse in giorni di lavoro della persona (es. 29,64 h con 4 h al
// giorno → 7,4 giorni), arrotondate al decimo.
export function hoursAsDays(hours: number, dailyHours: number) {
  return dailyHours > 0 ? Math.round((hours / dailyHours) * 10) / 10 : 0;
}

// "29,64 h · 7,4 gg": i saldi in ore si leggono sempre anche in giorni.
export function formatHoursAndDays(hours: number, dailyHours: number) {
  return `${formatAmount(hours)} h · ${formatAmount(hoursAsDays(hours, dailyHours))} gg`;
}

// Dettaglio di un saldo in ore sotto il residuo, una riga per informazione: le
// ore già approvate nei giorni che devono venire con quanto resta tolte quelle
// (lo stesso numero di "Nuova richiesta"), e quanto matura.
export function hourBalanceDetail(
  balance: { remaining: number; perMonth: number; planned: number },
  dailyHours: number
) {
  const lines = [];
  if (balance.planned > 0) {
    const left = Math.round((balance.remaining - balance.planned) * 100) / 100;
    lines.push(
      `Già approvate: ${formatHoursAndDays(balance.planned, dailyHours)}`,
      `Resta da chiedere: ${formatAmount(left)} h`
    );
  }
  lines.push(`A fine mese: +${formatAmount(balance.perMonth)} h`);
  return lines;
}

export const MISSING_BALANCE_TEXT = "Da impostare dalla busta paga (super admin)";

// "Versione" di una richiesta in attesa: cambia se cambia uno dei campi che
// chi la modifica può toccare. Serve a non far passare due modifiche (o una
// decisione) fatte su dati diversi da quelli che chi agisce ha visto.
export function leaveVersion(r: {
  type: string;
  startDate: Date;
  endDate: Date;
  hours: number | null;
  startTime?: string | null;
  endTime?: string | null;
  note?: string | null;
  recoveryCreditId?: string | null;
}) {
  return JSON.stringify([
    r.type,
    r.startDate.getTime(),
    r.endDate.getTime(),
    r.hours,
    r.startTime ?? null,
    r.endTime ?? null,
    r.note ?? null,
    r.recoveryCreditId ?? null,
  ]);
}
