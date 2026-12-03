"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  requireUser,
  requireWritableUser,
  requireAdmin,
  requireSuperAdmin,
  revokeSessions,
} from "@/lib/auth/session";
import { getLeaveBalancesForUsers } from "@/lib/leave-balance";
import { getRecoveryCreditsForUsers } from "@/lib/recovery-credits";
import { countedLeaveDays, isWorkingDay, slotsClash } from "@/lib/leave-days";
import { addUpcomingClosuresFor } from "@/lib/closures";
import { applyImport, parseImportFile, planImport, type ImportReport } from "@/lib/import-saldi";
import { formatAmount, hoursBetween } from "@/lib/leave-format";
import { maskLeaveForViewer } from "@/lib/leave-privacy";
import { nextDeactivatedAt } from "@/lib/retention";
import { purgeTaskArchive } from "@/lib/task-archive";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { randomBytes } from "crypto";
import { isOidcConfigured, isSsoManaged } from "@/lib/auth/oidc";
import { absenceConflict } from "@/lib/absence-conflicts";
import { can, canOnPerson } from "@/lib/permissions";
import { loggableClientsWhere } from "@/lib/clients";
import {
  LEAVE_SNAPSHOT_SELECT,
  notifyEventInvite,
  notifyLeaveDecision,
  notifyLeaveWithdrawn,
  notifyNewLeaveRequest,
  notifyTaskAssigned,
} from "@/lib/email/notifications";
import {
  EVENT_TYPES,
  leaveTypesFor,
  NOTE_REQUIRED_LEAVE_TYPES,
  OPTIONAL_HOURLY_LEAVE_TYPES,
  type LeaveType,
  PRESENCE_SLOTS,
  PRESENCE_MODES,
  ROLES,
  assignableRoles,
  isAdminRole,
  isSensitiveLeave,
  EMPLOYMENT_TYPES,
  TASK_STATUSES,
  TASK_PRIORITIES,
  CLIENT_CATEGORIES,
  PARTITA_IVA_ASSENZE_DAYS_PER_YEAR,
  type BalanceKind,
  type EmploymentType,
  RECOVERY_UNITS,
  RECOVERY_STATUS_OVERRIDES,
  type RecoveryUnit,
} from "@/lib/constants";

// Costruisce una Date a mezzanotte locale da una stringa "yyyy-MM-dd", evitando che
// `new Date(str)` la interpreti come UTC (che sfaserebbe il giorno con fusi negativi).
function localDate(dateStr: string) {
  return new Date(`${dateStr}T00:00:00`);
}

// Le action segnalano gli errori attesi (validazione, autorizzazione) restituendo
// { error } invece di lanciare: in produzione Next maschera i messaggi delle
// eccezioni lanciate lato server, quindi un throw non arriverebbe mai all'utente.
type ActionResult = { error: string } | undefined;

function isUniqueViolation(err: unknown) {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "P2002"
  );
}

// Risposta delle azioni di scrittura durante un'impersonificazione.
const READ_ONLY_ERROR = {
  error: "Stai vedendo l'app come un altro membro: in questa modalità non puoi modificare nulla",
};

// --- Team (admin e super admin) ---

// Un admin gestisce membri e admin; gli account dei super admin (e il ruolo
// super_admin stesso) li tocca solo un super admin.
const SUPER_ADMIN_ONLY_ERROR = {
  error: "Solo un super admin può gestire gli account dei super admin",
};

export async function createUser(formData: FormData) {
  // Solo admin e super admin. Gli altri, se hanno il permesso, chiedono un
  // nuovo utente (requestAccount): l'account si crea in Keycloak.
  const currentUser = await requireAdmin();

  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();
  const role = String(formData.get("role") ?? "membro");
  const employmentType = String(formData.get("employmentType") ?? "dipendente");
  // Con Keycloak la password locale serve solo ai super admin (emergenza): per
  // gli altri se ne genera una casuale mai comunicata, entreranno con l'SSO.
  const localPassword = !isOidcConfigured() || role === "super_admin";
  const password = localPassword
    ? String(formData.get("password") ?? "")
    : randomBytes(32).toString("base64");

  if (!name || !email || !password) {
    return {
      error: localPassword ? "Nome, email e password sono obbligatori" : "Nome ed email sono obbligatori",
    };
  }
  if (!ROLES.includes(role as (typeof ROLES)[number])) {
    return { error: "Ruolo non valido" };
  }
  if (!assignableRoles(currentUser.role).includes(role as (typeof ROLES)[number])) {
    return SUPER_ADMIN_ONLY_ERROR;
  }
  if (!EMPLOYMENT_TYPES.includes(employmentType as (typeof EMPLOYMENT_TYPES)[number])) {
    return { error: "Tipo di rapporto non valido" };
  }

  const passwordHash = await hashPassword(password);

  let userId: string;
  try {
    const created = await prisma.user.create({
      data: { name, email, passwordHash, role, employmentType },
    });
    userId = created.id;
  } catch (err) {
    if (isUniqueViolation(err)) {
      return { error: "Questa email è già in uso" };
    }
    throw err;
  }
  await addUpcomingClosuresFor(userId);

  revalidatePath("/team");
  revalidatePath("/team");
}

export async function updateUser(userId: string, formData: FormData) {
  const currentUser = await requireAdmin();

  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();
  const role = String(formData.get("role") ?? "membro");
  const employmentType = String(formData.get("employmentType") ?? "dipendente");
  const active = String(formData.get("active") ?? "true") === "true";
  const password = String(formData.get("password") ?? "");

  if (!name || !email) {
    return { error: "Nome ed email sono obbligatori" };
  }
  if (!ROLES.includes(role as (typeof ROLES)[number])) {
    return { error: "Ruolo non valido" };
  }
  if (!EMPLOYMENT_TYPES.includes(employmentType as (typeof EMPLOYMENT_TYPES)[number])) {
    return { error: "Tipo di rapporto non valido" };
  }
  if (!active && userId === currentUser.id) {
    return { error: "Non puoi disattivare il tuo account" };
  }

  const target = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, name: true, email: true, oidcSubject: true, active: true, deactivatedAt: true },
  });
  if (!target) {
    return { error: "Utente non trovato" };
  }
  // Né modificare un super admin né promuovere qualcuno a super admin.
  if (
    !assignableRoles(currentUser.role).includes(target.role as (typeof ROLES)[number]) ||
    !assignableRoles(currentUser.role).includes(role as (typeof ROLES)[number])
  ) {
    return SUPER_ADMIN_ONLY_ERROR;
  }

  // Utente gestito da Keycloak: nome ed email restano quelli di Keycloak. Con
  // l'SSO attivo la password locale si imposta solo per un super admin
  // (accesso d'emergenza): gli altri entrano solo con l'account aziendale.
  const ssoManaged = isSsoManaged(target);
  if (isOidcConfigured() && password && role !== "super_admin") {
    return { error: "La password degli utenti con account aziendale si gestisce su Keycloak" };
  }

  try {
    await prisma.user.update({
      where: { id: userId },
      data: {
        name: ssoManaged ? target.name : name,
        email: ssoManaged ? target.email : email,
        role,
        employmentType,
        active,
        // Cessazione del rapporto: da qui partono i 10 anni di conservazione.
        deactivatedAt: nextDeactivatedAt(active, target, new Date()),
        ...(password ? { passwordHash: await hashPassword(password) } : {}),
      },
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return { error: "Questa email è già in uso" };
    }
    throw err;
  }

  // Reset password da parte dell'admin: le sessioni attive del membro vanno
  // revocate tutte (chi conosce la vecchia password non deve restare dentro).
  if (password) {
    await revokeSessions(userId);
  }

  revalidatePath("/team");
}

export async function deleteUser(userId: string) {
  const currentUser = await requireAdmin();

  if (userId === currentUser.id) {
    return { error: "Non puoi eliminare il tuo account" };
  }

  const target = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });
  if (!target) {
    return { error: "Utente non trovato" };
  }
  if (!assignableRoles(currentUser.role).includes(target.role as (typeof ROLES)[number])) {
    return SUPER_ADMIN_ONLY_ERROR;
  }

  const [leaveCount, presenceCount, timeEntryCount, taskCount] =
    await Promise.all([
      prisma.leaveRequest.count({ where: { userId } }),
      prisma.presenceEntry.count({ where: { userId } }),
      prisma.timeEntry.count({ where: { userId } }),
      prisma.taskAssignee.count({ where: { userId } }),
    ]);
  if (leaveCount + presenceCount + timeEntryCount + taskCount > 0) {
    return {
      error:
        "Questo membro ha uno storico (ferie, presenze, ore loggate o task assegnati): disattivalo invece di eliminarlo, per non perdere i dati.",
    };
  }

  await prisma.user.delete({ where: { id: userId } });
  revalidatePath("/team");
}

// --- Profilo (utente corrente) ---

export async function updateOwnProfile(formData: FormData) {
  const currentUser = await requireWritableUser();
  if (!currentUser) return READ_ONLY_ERROR;
  if (isSsoManaged(currentUser)) {
    return { error: "Nome ed email arrivano dall'account aziendale: per cambiarli contatta l'IT" };
  }

  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();

  if (!name || !email) {
    return { error: "Nome ed email sono obbligatori" };
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing && existing.id !== currentUser.id) {
    return { error: "Questa email è già in uso" };
  }

  await prisma.user.update({
    where: { id: currentUser.id },
    data: { name, email },
  });

  revalidatePath("/", "layout");
}

export async function changeOwnPassword(formData: FormData) {
  const currentUser = await requireWritableUser();
  if (!currentUser) return READ_ONLY_ERROR;
  // Con Keycloak la password locale serve solo ai super admin (emergenza).
  if (isOidcConfigured() && currentUser.role !== "super_admin") {
    return { error: "La password si gestisce sull'account aziendale (Keycloak)" };
  }

  const currentPassword = String(formData.get("currentPassword") ?? "");
  const newPassword = String(formData.get("newPassword") ?? "");
  const confirmPassword = String(formData.get("confirmPassword") ?? "");

  if (!currentPassword || !newPassword || !confirmPassword) {
    return { error: "Compila tutti i campi" };
  }
  if (newPassword.length < 8) {
    return { error: "La nuova password deve avere almeno 8 caratteri" };
  }
  if (newPassword !== confirmPassword) {
    return { error: "Le due password non coincidono" };
  }

  // L'hash non è nel session user (omit globale): va richiesto esplicitamente.
  const dbUser = await prisma.user.findUnique({
    where: { id: currentUser.id },
    omit: { passwordHash: false },
  });
  const valid = await verifyPassword(currentPassword, dbUser?.passwordHash ?? "");
  if (!valid) {
    return { error: "La password attuale non è corretta" };
  }

  await prisma.user.update({
    where: { id: currentUser.id },
    data: { passwordHash: await hashPassword(newPassword) },
  });

  // Dopo il cambio password le sessioni sugli altri dispositivi non devono
  // restare valide (es. password cambiata perché compromessa).
  await revokeSessions(currentUser.id, { exceptCurrent: true });
}

// --- Ferie / permesso / malattia ---

type ParsedLeave = {
  type: LeaveType;
  startDate: Date;
  endDate: Date;
  hours: number | null;
  startTime: string | null;
  endTime: string | null;
  note: string | null;
  recoveryCreditId: string | null;
};

// Legge e controlla i campi del form di richiesta (nuova o modificata) per la
// persona `targetUserId`. `excludeRequestId`: la richiesta che si sta
// modificando, da non contare né nelle sovrapposizioni né nei recuperi.
async function parseLeaveForm(
  formData: FormData,
  target: { id: string; employmentType: string },
  excludeRequestId: string | null
): Promise<{ error: string } | ParsedLeave> {
  const type = String(formData.get("type") ?? "");
  const startDateRaw = String(formData.get("startDate") ?? "");
  const endDateRaw = String(formData.get("endDate") ?? startDateRaw) || startDateRaw;
  const startTimeRaw = String(formData.get("startTime") ?? "").trim();
  const endTimeRaw = String(formData.get("endTime") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim() || null;

  // Dipendenti: ferie/permesso/recupero/malattia. Partite IVA: assenza
  // (monte unico), recupero e assenza non retribuita (fuori monte).
  if (!leaveTypesFor(target.employmentType).includes(type as LeaveType)) {
    return { error: "Tipo di richiesta non valido" };
  }
  if (!startDateRaw) {
    return { error: "La data è obbligatoria" };
  }
  // Un recupero può smaltire un recupero da fare registrato dal super admin:
  // in quel caso il motivo è già lì e la nota diventa facoltativa.
  const recoveryCreditIdRaw =
    type === "recupero" ? String(formData.get("recoveryCreditId") ?? "").trim() : "";
  const recoveryCredit = recoveryCreditIdRaw
    ? await prisma.recoveryCredit.findFirst({
        where: { id: recoveryCreditIdRaw, userId: target.id },
        select: { id: true, unit: true },
      })
    : null;
  if (recoveryCreditIdRaw && !recoveryCredit) {
    return { error: "Recupero da fare non trovato" };
  }
  if (NOTE_REQUIRED_LEAVE_TYPES.includes(type as LeaveType) && !note && !recoveryCredit) {
    return { error: "Per il recupero la nota è obbligatoria: indica il motivo (es. la trasferta)" };
  }
  // A ore = un solo giorno con una fascia oraria: il permesso sempre,
  // recupero e assenza quando si sceglie "A ore" (o quando il recupero da
  // fare è in ore).
  const isHourly =
    type === "permesso" ||
    (OPTIONAL_HOURLY_LEAVE_TYPES.includes(type as LeaveType) &&
      (recoveryCredit ? recoveryCredit.unit === "ore" : String(formData.get("unit") ?? "") === "ore"));
  const effectiveEndDateRaw = isHourly ? startDateRaw : endDateRaw;
  if (effectiveEndDateRaw < startDateRaw) {
    return { error: "La data di fine non può precedere quella di inizio" };
  }

  // A ore si indica la fascia (dalle/alle): le ore ne sono la durata. Dal
  // saldo un permesso scala al massimo le ore di una giornata (leave-balance.ts).
  let hours: number | null = null;
  let startTime: string | null = null;
  let endTime: string | null = null;
  if (isHourly) {
    if (!startTimeRaw || !endTimeRaw) {
      return { error: "Indica la fascia oraria (dalle / alle)" };
    }
    hours = hoursBetween(startTimeRaw, endTimeRaw);
    if (hours === null) {
      return { error: "Fascia oraria non valida: l'orario di fine deve seguire quello di inizio" };
    }
    startTime = startTimeRaw;
    endTime = endTimeRaw;
  }

  const startDate = localDate(startDateRaw);
  const endDate = localDate(effectiveEndDateRaw);
  // Festivi e weekend non si chiedono: non pesano su ferie, permessi o assenze.
  if (isHourly ? !isWorkingDay(startDate) : countedLeaveDays(startDate, endDate) === 0) {
    return {
      error: isHourly
        ? "È un giorno festivo o nel weekend: non serve chiedere il permesso"
        : "Nel periodo non ci sono giorni lavorativi (solo weekend o festivi)",
    };
  }

  const conflict = await findLeaveConflict(target.id, { startDate, endDate, startTime, endTime }, excludeRequestId);
  if (conflict) return { error: conflict };

  // Il recupero non può superare quanto resta del recupero da fare (le
  // richieste già approvate o in attesa collegate lo hanno già in parte coperto).
  if (recoveryCredit) {
    const open = (await getRecoveryCreditsForUsers([target.id], excludeRequestId))
      .get(target.id)
      ?.find((c) => c.id === recoveryCredit.id);
    const left = open ? Math.max(open.amount - open.used - open.pending, 0) : 0;
    const requested = recoveryCredit.unit === "ore" ? (hours ?? 0) : countedLeaveDays(startDate, endDate);
    if (requested > left + 1e-9) {
      const unit = recoveryCredit.unit === "ore" ? "ore" : "giorni";
      return {
        error:
          left > 0
            ? `Di questo recupero restano ${formatAmount(left)} ${unit}: riduci la richiesta`
            : "Questo recupero è già coperto da altre richieste",
      };
    }
  }

  return {
    type: type as LeaveType,
    startDate,
    endDate,
    hours,
    startTime,
    endTime,
    note,
    recoveryCreditId: recoveryCredit?.id ?? null,
  };
}

// Una richiesta si sovrappone a un'altra (non rifiutata) della stessa persona
// se tocca uno stesso giorno, salvo quando sono entrambe a ore con fasce che
// non si toccano (es. permesso 9–11 e permesso 15–17 dello stesso giorno).
async function findLeaveConflict(
  userId: string,
  request: { startDate: Date; endDate: Date; startTime: string | null; endTime: string | null },
  excludeRequestId: string | null
): Promise<string | null> {
  const overlapping = await prisma.leaveRequest.findMany({
    where: {
      userId,
      status: { not: "rejected" },
      startDate: { lte: request.endDate },
      endDate: { gte: request.startDate },
      ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}),
    },
    select: { startTime: true, endTime: true },
  });
  const clash = overlapping.find((other) => slotsClash(request, other));
  if (!clash) return null;
  return clash.startTime && clash.endTime && request.startTime
    ? `C'è già una richiesta a ore in questo giorno (${clash.startTime}–${clash.endTime}) che si sovrappone alla fascia`
    : "C'è già una richiesta che copre (in parte) queste date";
}

export async function createLeaveRequest(formData: FormData) {
  const user = await requireWritableUser();
  if (!user) return READ_ONLY_ERROR;

  // Un admin può registrare ferie/permesso/malattia per conto di un altro
  // membro (es. malattia comunicata a voce): in quel caso la richiesta nasce già
  // approvata/registrata, senza passare dal flusso di approvazione.
  const targetUserIdRaw = String(formData.get("userId") ?? "").trim();
  const targetUserId = targetUserIdRaw || user.id;
  const onBehalfOfOther = targetUserId !== user.id;
  if (onBehalfOfOther && !isAdminRole(user.role)) {
    return { error: "Non autorizzato" };
  }

  const targetUser = onBehalfOfOther
    ? await prisma.user.findUnique({
        where: { id: targetUserId },
        select: { id: true, employmentType: true },
      })
    : user;
  if (!targetUser) {
    return { error: "Membro non trovato" };
  }

  const parsed = await parseLeaveForm(formData, targetUser, null);
  if ("error" in parsed) {
    return onBehalfOfOther ? { error: parsed.error.replace("C'è già una richiesta", "Questo membro ha già una richiesta") } : parsed;
  }

  // La malattia si registra e basta, non richiede approvazione. Le richieste
  // inserite dall'admin per conto di altri nascono già approvate.
  const status =
    parsed.type === "malattia"
      ? "registrata"
      : onBehalfOfOther
        ? "approved"
        : "pending";

  const created = await prisma.leaveRequest.create({
    data: { userId: targetUserId, status, ...parsed },
  });

  revalidateLeavePaths(targetUserId);
  // Avviso ai responsabili ferie (e ai responsabili del reparto che possono
  // approvare): solo per le richieste fatte dalla persona stessa.
  if (!onBehalfOfOther) after(() => notifyNewLeaveRequest(created.id, user.id));
}

// Chi ha fatto una richiesta può cambiarla finché è in attesa: torna in attesa
// con i nuovi dati e chi deve approvarla viene avvisato.
export async function updateOwnLeaveRequest(requestId: string, formData: FormData): Promise<ActionResult> {
  const user = await requireWritableUser();
  if (!user) return READ_ONLY_ERROR;

  const request = await prisma.leaveRequest.findUnique({
    where: { id: requestId },
    select: { userId: true, status: true },
  });
  if (!request || request.userId !== user.id) {
    return { error: "Richiesta non trovata" };
  }
  if (request.status !== "pending") {
    return { error: "La richiesta è già stata decisa: per cambiarla chiedi a un admin" };
  }

  const parsed = await parseLeaveForm(formData, user, requestId);
  if ("error" in parsed) return parsed;
  if (parsed.type === "malattia") {
    return { error: "La malattia non passa dall'approvazione: registrala come nuova richiesta" };
  }

  // Solo se è ancora in attesa (nel frattempo qualcuno potrebbe averla decisa).
  const updated = await prisma.leaveRequest.updateMany({
    where: { id: requestId, userId: user.id, status: "pending" },
    data: parsed,
  });
  if (updated.count === 0) {
    return { error: "La richiesta è già stata decisa: per cambiarla chiedi a un admin" };
  }
  revalidateLeavePaths(user.id);
  after(() => notifyNewLeaveRequest(requestId, user.id, "modificata"));
}

// Chi ha fatto una richiesta può ritirarla finché è in attesa: sparisce, e
// chi doveva approvarla viene avvisato. Una malattia registrata per errore la
// toglie un admin (riporta in attesa e rifiuta) o il super admin.
export async function withdrawOwnLeaveRequest(requestId: string): Promise<ActionResult> {
  const user = await requireWritableUser();
  if (!user) return READ_ONLY_ERROR;

  const request = await prisma.leaveRequest.findUnique({
    where: { id: requestId },
    select: LEAVE_SNAPSHOT_SELECT,
  });
  if (!request || request.userId !== user.id) {
    return { error: "Richiesta non trovata" };
  }
  const deleted = await prisma.leaveRequest.deleteMany({
    where: { id: requestId, userId: user.id, status: "pending" },
  });
  if (deleted.count === 0) {
    return { error: "La richiesta è già stata decisa: per annullarla chiedi a un admin" };
  }
  revalidateLeavePaths(user.id);
  after(() => notifyLeaveWithdrawn(request, user.id));
}

export async function updateLeaveStatus(
  requestId: string,
  status: "approved" | "rejected"
): Promise<ActionResult> {
  // Admin e super admin; oppure chi ha il permesso "Approvare le richieste"
  // sulla persona (es. il responsabile del suo reparto). Mai le proprie,
  // nemmeno per gli admin: le decide un altro admin.
  const currentUser = await requireWritableUser();
  if (!currentUser) return READ_ONLY_ERROR;

  const request = await prisma.leaveRequest.findUnique({
    where: { id: requestId },
    select: { type: true, userId: true },
  });
  if (!request) {
    return { error: "Richiesta non trovata" };
  }
  if (request.userId === currentUser.id) {
    return { error: "Non puoi decidere le tue richieste: le approva un altro admin" };
  }
  if (!isAdminRole(currentUser.role)) {
    // Il responsabile non vede malattie e permessi 104 (dati sanitari): non
    // li gestisce, li decide un admin.
    if (isSensitiveLeave(request.type) || !(await canOnPerson(currentUser, "approvare", request.userId))) {
      return { error: "Non autorizzato" };
    }
  }

  // La malattia non si "approva": una malattia riportata in attesa e poi
  // confermata torna "registrata", come quando nasce.
  const nextStatus =
    status === "approved" && request.type === "malattia" ? "registrata" : status;

  // updateMany invece di update: se la richiesta non è più pending (es. già
  // gestita da un altro admin) non deve esplodere con P2025, solo non fare nulla.
  const updated = await prisma.leaveRequest.updateMany({
    where: { id: requestId, status: "pending" },
    data: { status: nextStatus },
  });
  if (updated.count === 0) {
    return { error: "Richiesta già gestita o non più in attesa" };
  }
  revalidateLeavePaths(request.userId);
  after(() => notifyLeaveDecision(requestId, currentUser.id));
}

// Un admin può sempre riportare in attesa una richiesta già decisa
// (approvata, rifiutata o malattia registrata) per ridecidere. Il dipendente
// non può fare nulla sulla richiesta.
export async function revertLeaveToPending(requestId: string): Promise<ActionResult> {
  await requireAdmin();

  const request = await prisma.leaveRequest.findUnique({
    where: { id: requestId },
    select: { userId: true, status: true, startDate: true, endDate: true },
  });
  if (!request) {
    return { error: "Richiesta non trovata" };
  }
  if (request.status === "pending") {
    return { error: "La richiesta è già in attesa" };
  }

  // Una richiesta rifiutata non occupa le date: nel frattempo il membro può
  // averne fatta un'altra sugli stessi giorni. Riportarla in attesa creerebbe
  // una sovrapposizione, quindi la blocchiamo.
  if (request.status === "rejected") {
    const overlapping = await prisma.leaveRequest.findFirst({
      where: {
        id: { not: requestId },
        userId: request.userId,
        status: { not: "rejected" },
        startDate: { lte: request.endDate },
        endDate: { gte: request.startDate },
      },
    });
    if (overlapping) {
      return {
        error:
          "Il membro ha già un'altra richiesta su queste date: non è possibile riportarla in attesa",
      };
    }
  }

  const updated = await prisma.leaveRequest.updateMany({
    where: { id: requestId, status: { not: "pending" } },
    data: { status: "pending" },
  });
  if (updated.count === 0) {
    return { error: "La richiesta è già in attesa" };
  }
  revalidateLeavePaths(request.userId);
}

// Solo super admin: elimina una richiesta (ferie, permesso, malattia...) in
// qualunque stato, es. inserita per errore. I saldi si ricalcolano da soli
// (si basano sulle richieste approvate) e un recupero da fare collegato torna
// a contare solo le richieste rimaste.
export async function deleteLeaveRequest(requestId: string): Promise<ActionResult> {
  await requireSuperAdmin();
  const request = await prisma.leaveRequest.findUnique({
    where: { id: requestId },
    select: { userId: true },
  });
  if (!request) {
    return { error: "Richiesta non trovata (forse è già stata eliminata)" };
  }
  await prisma.leaveRequest.delete({ where: { id: requestId } });
  revalidateLeavePaths(request.userId);
}

// Monte assenze di una partita IVA, impostato dal super admin: si salva la
// rettifica che, nell'anno corrente, porta il residuo esattamente al numero
// inserito; da lì le richieste approvate lo scalano normalmente.
export async function setLeaveBalances(
  entries: { userId: string; kind: BalanceKind; remaining: number }[]
): Promise<ActionResult> {
  await requireSuperAdmin();
  if (entries.length === 0) return;

  const year = new Date().getFullYear();
  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set(entries.map((e) => e.userId))] } },
    select: { id: true, employmentType: true },
  });
  const userById = new Map(users.map((u) => [u.id, u]));

  for (const entry of entries) {
    const user = userById.get(entry.userId);
    if (!user) return { error: "Membro non trovato" };
    if (user.employmentType !== "partita_iva" || entry.kind !== "assenze") {
      return { error: "Tipo di saldo non valido per questo membro" };
    }
    if (!Number.isFinite(entry.remaining) || Math.abs(entry.remaining) > 9999) {
      return { error: "Valore del saldo non valido" };
    }
  }

  const balances = await getLeaveBalancesForUsers(
    users.map((u) => ({ id: u.id, employmentType: u.employmentType as EmploymentType })),
    year
  );

  await prisma.$transaction(
    entries.map((entry) => {
      const balance = balances.get(entry.userId)!;
      const used = balance.kind === "assenze" ? balance.assenzeUsed : 0;
      // Rettifica = residuo voluto − monte annuale + già goduto quest'anno.
      const amount = entry.remaining - PARTITA_IVA_ASSENZE_DAYS_PER_YEAR + used;
      return prisma.leaveBalanceAdjustment.upsert({
        where: { userId_year_kind: { userId: entry.userId, year, kind: entry.kind } },
        create: { userId: entry.userId, year, kind: entry.kind, amount },
        update: { amount, setAt: new Date() },
      });
    })
  );

  for (const userId of userById.keys()) revalidateLeavePaths(userId);
}

// Numero scritto come nella busta paga ("22,42", anche negativo).
function parseHours(raw: FormDataEntryValue | null) {
  const normalized = String(raw ?? "").trim().replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return null;
  const value = Number(normalized);
  return Math.abs(value) <= 9999 ? value : null;
}

// Saldi di un dipendente presi dalla busta paga (solo super admin): residuo di
// ferie e ROL alla fine del mese della busta, quote annue e ore al giorno.
// Da qui maturano 1/12 a fine mese e scalano le richieste approvate dal mese
// dopo. La stessa busta reinserita sovrascrive quella salvata.
export async function setBalanceStart(userId: string, formData: FormData): Promise<ActionResult> {
  await requireSuperAdmin();
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { employmentType: true },
  });
  if (!user) return { error: "Membro non trovato" };
  if (user.employmentType === "partita_iva") {
    return { error: "Le partite IVA non hanno ferie e ROL in busta paga" };
  }

  const monthRaw = String(formData.get("month") ?? "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthRaw)) return { error: "Indica il mese della busta paga" };
  const [y, m] = monthRaw.split("-").map(Number);
  const month = new Date(y, m - 1, 1);
  const now = new Date();
  if (month > new Date(now.getFullYear(), now.getMonth(), 1)) {
    return { error: "Il mese della busta paga non può essere nel futuro" };
  }

  const ferieHours = parseHours(formData.get("ferieHours"));
  const rolHours = parseHours(formData.get("rolHours"));
  const ferieHoursPerYear = parseHours(formData.get("ferieHoursPerYear"));
  const rolHoursPerYear = parseHours(formData.get("rolHoursPerYear"));
  const dailyHours = parseHours(formData.get("dailyHours"));
  if (ferieHours === null) return { error: "Residuo ferie: inserisci un numero (es. 22,42)" };
  if (rolHours === null) return { error: "Residuo ROL: inserisci un numero (es. -8,97)" };
  if (ferieHoursPerYear === null || ferieHoursPerYear < 0) return { error: "Ferie l'anno: inserisci le ore (es. 86,67)" };
  if (rolHoursPerYear === null || rolHoursPerYear < 0) return { error: "ROL l'anno: inserisci le ore (es. 14)" };
  if (dailyHours === null || dailyHours <= 0 || dailyHours > 12) return { error: "Ore al giorno: inserisci un numero tra 1 e 12" };

  const data = { ferieHours, rolHours, ferieHoursPerYear, rolHoursPerYear };
  await prisma.$transaction([
    prisma.leaveBalanceStart.upsert({
      where: { userId_month: { userId, month } },
      create: { userId, month, ...data },
      update: data,
    }),
    prisma.user.update({ where: { id: userId }, data: { dailyHours } }),
  ]);
  revalidateLeavePaths(userId);
}

// --- Recuperi da fare (solo super admin) ---

export async function createRecoveryCredit(formData: FormData): Promise<ActionResult> {
  await requireSuperAdmin();

  const userId = String(formData.get("userId") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  const unit = String(formData.get("unit") ?? "");
  const amount = Number(String(formData.get("amount") ?? "").trim().replace(",", "."));
  const earnedOnRaw = String(formData.get("earnedOn") ?? "");

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) return { error: "Membro non trovato" };
  if (!reason) return { error: "Indica il motivo (es. trasferta Milano)" };
  if (!RECOVERY_UNITS.includes(unit as RecoveryUnit)) return { error: "Unità non valida" };
  if (!Number.isFinite(amount) || amount <= 0 || amount > 999) {
    return { error: "Indica una quantità valida" };
  }
  if (!earnedOnRaw) return { error: "Indica la data" };

  await prisma.recoveryCredit.create({
    data: { userId, reason, unit, amount, earnedOn: localDate(earnedOnRaw) },
  });
  revalidateLeavePaths(userId);
}

// override null = torna allo stato calcolato dalle richieste.
export async function setRecoveryCreditStatus(
  creditId: string,
  override: "da_fare" | "fatto" | null
): Promise<ActionResult> {
  await requireSuperAdmin();
  if (override !== null && !RECOVERY_STATUS_OVERRIDES.includes(override)) {
    return { error: "Stato non valido" };
  }
  const credit = await prisma.recoveryCredit.findUnique({
    where: { id: creditId },
    select: { userId: true },
  });
  if (!credit) return { error: "Recupero non trovato" };

  await prisma.recoveryCredit.update({
    where: { id: creditId },
    data: { statusOverride: override },
  });
  revalidateLeavePaths(credit.userId);
}

// Le richieste collegate restano: perdono solo il collegamento.
export async function deleteRecoveryCredit(creditId: string): Promise<ActionResult> {
  await requireSuperAdmin();
  const credit = await prisma.recoveryCredit.findUnique({
    where: { id: creditId },
    select: { userId: true },
  });
  if (!credit) return { error: "Recupero non trovato" };

  await prisma.recoveryCredit.delete({ where: { id: creditId } });
  revalidateLeavePaths(credit.userId);
}

// --- Chiusure aziendali (admin e super admin) ---

// Una chiusura vale per tutto il team: per ogni membro attivo nasce una
// richiesta "chiusura" già approvata, che scala ferie o assenze. Le ferie già
// approvate negli stessi giorni restano: il giorno si scala una volta sola.
export async function createCompanyClosure(formData: FormData): Promise<ActionResult> {
  await requireAdmin();

  const startDateRaw = String(formData.get("startDate") ?? "");
  const endDateRaw = String(formData.get("endDate") ?? "") || startDateRaw;
  const note = String(formData.get("note") ?? "").trim() || null;
  if (!startDateRaw) return { error: "La data è obbligatoria" };
  if (endDateRaw < startDateRaw) {
    return { error: "La data di fine non può precedere quella di inizio" };
  }
  const startDate = localDate(startDateRaw);
  const endDate = localDate(endDateRaw);

  const overlapping = await prisma.companyClosure.findFirst({
    where: { startDate: { lte: endDate }, endDate: { gte: startDate } },
  });
  if (overlapping) {
    return { error: "C'è già una chiusura aziendale che copre (in parte) queste date" };
  }

  const members = await prisma.user.findMany({ where: { active: true }, select: { id: true } });
  await prisma.companyClosure.create({
    data: {
      startDate,
      endDate,
      note,
      requests: {
        create: members.map((member) => ({
          userId: member.id,
          type: "chiusura",
          status: "approved",
          startDate,
          endDate,
          note,
        })),
      },
    },
  });
  revalidateClosurePaths();
}

// Elimina la chiusura e le richieste collegate di tutti i membri.
export async function deleteCompanyClosure(closureId: string): Promise<ActionResult> {
  await requireAdmin();
  const deleted = await prisma.companyClosure.deleteMany({ where: { id: closureId } });
  if (deleted.count === 0) {
    return { error: "Chiusura non trovata (forse è già stata eliminata)" };
  }
  revalidateClosurePaths();
}

// Una chiusura tocca le richieste e i saldi di tutto il team.
function revalidateClosurePaths() {
  revalidatePath("/team", "layout");
  revalidatePath("/richieste");
  revalidatePath("/panoramica");
  revalidatePath("/calendario");
  revalidatePath("/calendario");
  revalidatePath("/");
}

function revalidateLeavePaths(userId: string) {
  revalidatePath("/team");
  revalidatePath("/richieste");
  revalidatePath("/panoramica");
  revalidatePath(`/team/${userId}`);
  revalidatePath("/calendario");
  revalidatePath("/");
}

// --- Calendario eventi (riunioni / shooting / altro) ---

type EventFormData = {
  title: string;
  type: string;
  startAt: Date;
  endAt: Date;
  location: string | null;
  description: string | null;
};

// Campi del form evento, condivisi tra creazione e modifica.
function parseEventForm(
  formData: FormData
): { error: string } | { data: EventFormData; participantIds: string[] } {
  const title = String(formData.get("title") ?? "").trim();
  const type = String(formData.get("type") ?? "");
  const startAtRaw = String(formData.get("startAt") ?? "");
  const endAtRaw = String(formData.get("endAt") ?? "");
  const location = String(formData.get("location") ?? "").trim() || null;
  const description =
    String(formData.get("description") ?? "").trim() || null;
  const participantIds = [...new Set(formData.getAll("participantIds").map(String))];

  if (!title || !EVENT_TYPES.includes(type as (typeof EVENT_TYPES)[number])) {
    return { error: "Dati evento non validi" };
  }
  if (!startAtRaw || !endAtRaw) {
    return { error: "Le date/ora sono obbligatorie" };
  }
  const startAt = new Date(startAtRaw);
  const endAt = new Date(endAtRaw);
  if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
    return { error: "Le date/ora non sono valide" };
  }
  if (endAt < startAt) {
    return { error: "La fine non può precedere l'inizio" };
  }

  return {
    data: { title, type, startAt, endAt, location, description },
    participantIds,
  };
}

// Chi è assente (giornata intera, già approvata/registrata) nelle date
// dell'evento non può essere invitato: il form lo impedisce, qui lo si garantisce.
async function participantAbsenceError(
  participantIds: string[],
  startAt: Date,
  endAt: Date,
  viewer: Parameters<typeof maskLeaveForViewer>[1]
): Promise<ActionResult> {
  if (participantIds.length === 0) return;
  const [absences, participants] = await Promise.all([
    prisma.leaveRequest.findMany({
      where: {
        userId: { in: participantIds },
        status: { not: "rejected" },
        startDate: { lte: endAt },
        endDate: { gte: new Date(startAt.getFullYear(), startAt.getMonth(), startAt.getDate()) },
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
    prisma.user.findMany({
      where: { id: { in: participantIds } },
      select: { id: true, name: true },
    }),
  ]);
  for (const participant of participants) {
    // Il motivo finisce nel messaggio d'errore: niente "Malattia" dei colleghi.
    const conflict = absenceConflict(
      absences.map((absence) => maskLeaveForViewer(absence, viewer)),
      participant.id,
      startAt,
      endAt
    );
    if (conflict?.kind === "blocked") {
      return {
        error: `${participant.name} è assente in quelle date (${conflict.reason}). Rimuovi questa persona dai partecipanti`,
      };
    }
  }
}

// Può modificare ed eliminare un evento: admin, chi l'ha creato, o un partecipante.
async function eventAccessError(
  eventId: string,
  user: { id: string; role: string }
): Promise<ActionResult> {
  const event = await prisma.calendarEvent.findUnique({
    where: { id: eventId },
    select: { createdById: true },
  });
  if (!event) {
    return { error: "Evento non trovato (forse è stato eliminato)" };
  }
  if (isAdminRole(user.role) || event.createdById === user.id) return;
  const isParticipant = await prisma.eventParticipant.findUnique({
    where: { eventId_userId: { eventId, userId: user.id } },
  });
  if (!isParticipant) {
    return { error: "Non autorizzato" };
  }
}

export async function createEvent(formData: FormData): Promise<ActionResult> {
  const user = await requireWritableUser();
  if (!user) return READ_ONLY_ERROR;

  const parsed = parseEventForm(formData);
  if ("error" in parsed) return { error: parsed.error };
  const { data, participantIds } = parsed;

  const absenceError = await participantAbsenceError(participantIds, data.startAt, data.endAt, user);
  if (absenceError) return absenceError;

  const event = await prisma.calendarEvent.create({
    data: {
      ...data,
      createdById: user.id,
      participants: {
        create: participantIds.map((userId) => ({ userId })),
      },
    },
  });

  revalidatePath("/");
  revalidatePath("/calendario");
  after(() => notifyEventInvite(event.id, participantIds, user.id));
}

// Modifica dal dettaglio dell'evento: tutti i campi, partecipanti compresi.
export async function updateEvent(eventId: string, formData: FormData): Promise<ActionResult> {
  const user = await requireWritableUser();
  if (!user) return READ_ONLY_ERROR;

  const accessError = await eventAccessError(eventId, user);
  if (accessError) return accessError;

  const parsed = parseEventForm(formData);
  if ("error" in parsed) return { error: parsed.error };
  const { data, participantIds } = parsed;

  const absenceError = await participantAbsenceError(participantIds, data.startAt, data.endAt, user);
  if (absenceError) return absenceError;

  const previous = await prisma.eventParticipant.findMany({
    where: { eventId },
    select: { userId: true },
  });

  await prisma.calendarEvent.update({
    where: { id: eventId },
    data: {
      ...data,
      participants: {
        deleteMany: {},
        create: participantIds.map((userId) => ({ userId })),
      },
    },
  });

  revalidatePath("/");
  revalidatePath("/calendario");
  // Invita solo chi è stato aggiunto adesso.
  const previousIds = new Set(previous.map((p) => p.userId));
  const added = participantIds.filter((id) => !previousIds.has(id));
  if (added.length > 0) after(() => notifyEventInvite(eventId, added, user.id));
}

export async function deleteEvent(eventId: string): Promise<ActionResult> {
  const user = await requireWritableUser();
  if (!user) return READ_ONLY_ERROR;

  const accessError = await eventAccessError(eventId, user);
  if (accessError) return accessError;

  await prisma.calendarEvent.delete({ where: { id: eventId } });
  revalidatePath("/");
  revalidatePath("/calendario");
}

// --- Calendario presenze (self-log, nessuna approvazione) ---

// Slot incompatibili sullo stesso giorno: "giornata intera" non può convivere
// con mattina/pomeriggio (e viceversa). Impostare uno slot rimuove i conflitti.
function conflictingSlots(slot: string) {
  return slot === "giornata_intera" ? ["mattina", "pomeriggio"] : ["giornata_intera"];
}

export async function createPresenceEntry(formData: FormData) {
  const user = await requireWritableUser();
  if (!user) return READ_ONLY_ERROR;

  const date = String(formData.get("date") ?? "");
  const slot = String(formData.get("slot") ?? "");
  const mode = String(formData.get("mode") ?? "");

  if (!date) {
    return { error: "La data è obbligatoria" };
  }
  if (!PRESENCE_SLOTS.includes(slot as (typeof PRESENCE_SLOTS)[number])) {
    return { error: "Fascia oraria non valida" };
  }
  if (!PRESENCE_MODES.includes(mode as (typeof PRESENCE_MODES)[number])) {
    return { error: "Modalità non valida" };
  }

  await prisma.$transaction([
    prisma.presenceEntry.deleteMany({
      where: {
        userId: user.id,
        date: localDate(date),
        slot: { in: conflictingSlots(slot) },
      },
    }),
    prisma.presenceEntry.upsert({
      where: {
        userId_date_slot: { userId: user.id, date: localDate(date), slot },
      },
      update: { mode },
      create: { userId: user.id, date: localDate(date), slot, mode },
    }),
  ]);

  revalidatePath("/calendario");
}

// Applica la stessa fascia oraria/modalità a più giorni in un colpo solo
// (es. "tutti i lunedì e giovedì in ufficio la mattina"). Un admin può
// farlo anche sul calendario di un altro membro del team.
export async function createPresenceEntries({
  userId: targetUserId,
  dates,
  slot,
  mode,
  replace = [],
}: {
  userId?: string;
  dates: string[];
  slot: string;
  mode: string;
  // Presenze esistenti da rimuovere nella stessa transazione: usato quando si
  // "modifica" un box esistente cambiandogli fascia oraria (sostituzione, non
  // aggiunta).
  replace?: { date: string; slot: string }[];
}) {
  const user = await requireWritableUser();
  if (!user) return READ_ONLY_ERROR;
  const userId = targetUserId ?? user.id;
  if (userId !== user.id && !isAdminRole(user.role)) {
    return { error: "Non autorizzato" };
  }

  if (dates.length === 0) {
    return { error: "Seleziona almeno un giorno" };
  }
  if (!PRESENCE_SLOTS.includes(slot as (typeof PRESENCE_SLOTS)[number])) {
    return { error: "Fascia oraria non valida" };
  }
  if (!PRESENCE_MODES.includes(mode as (typeof PRESENCE_MODES)[number])) {
    return { error: "Modalità non valida" };
  }

  await prisma.$transaction([
    ...replace.map((item) =>
      prisma.presenceEntry.deleteMany({
        where: { userId, date: localDate(item.date), slot: item.slot },
      })
    ),
    ...dates.map((date) =>
      prisma.presenceEntry.deleteMany({
        where: {
          userId,
          date: localDate(date),
          slot: { in: conflictingSlots(slot) },
        },
      })
    ),
    ...dates.map((date) =>
      prisma.presenceEntry.upsert({
        where: {
          userId_date_slot: { userId, date: localDate(date), slot },
        },
        update: { mode },
        create: { userId, date: localDate(date), slot, mode },
      })
    ),
  ]);

  revalidatePath("/calendario");
}

export async function deletePresenceEntry(entryId: string) {
  const user = await requireWritableUser();
  if (!user) return READ_ONLY_ERROR;
  await prisma.presenceEntry.delete({
    where: { id: entryId, userId: user.id },
  });
  revalidatePath("/calendario");
}

// Elimina più presenze selezionate dal calendario (per data + fascia oraria,
// così non serve conoscere l'id della riga lato client). Un admin può
// farlo anche sul calendario di un altro membro del team.
export async function deletePresenceEntries({
  userId: targetUserId,
  items,
}: {
  userId?: string;
  items: { date: string; slot: string }[];
}) {
  const user = await requireWritableUser();
  if (!user) return READ_ONLY_ERROR;
  const userId = targetUserId ?? user.id;
  if (userId !== user.id && !isAdminRole(user.role)) {
    return { error: "Non autorizzato" };
  }

  if (items.length === 0) {
    return { error: "Seleziona almeno un giorno" };
  }

  await prisma.$transaction(
    items.map((item) =>
      prisma.presenceEntry.deleteMany({
        where: { userId, date: localDate(item.date), slot: item.slot },
      })
    )
  );

  revalidatePath("/calendario");
}

// --- Clienti (admin e super admin) ---

// "Fa parte di" e "Chi può loggare" (solo admin). Un solo livello: il padre
// non può essere a sua volta una voce, né un cliente che ha già voci.
async function parseClientStructure(
  formData: FormData,
  clientId?: string
): Promise<{ error: string } | { parentId: string | null; loggerIds: string[] }> {
  const parentId = String(formData.get("parentId") ?? "").trim() || null;
  const loggerIds = [...new Set(formData.getAll("loggerIds").map(String).filter(Boolean))];

  if (parentId) {
    if (parentId === clientId) return { error: "Un cliente non può far parte di sé stesso" };
    const parent = await prisma.client.findUnique({ where: { id: parentId }, select: { parentId: true } });
    if (!parent) return { error: "Cliente padre non trovato" };
    if (parent.parentId) return { error: "Il cliente padre è già una voce di un altro cliente" };
    if (clientId && (await prisma.client.count({ where: { parentId: clientId } })) > 0) {
      return { error: "Questo cliente ha già delle voci: non può far parte di un altro cliente" };
    }
  }
  if (loggerIds.length > 0) {
    const found = await prisma.user.count({ where: { id: { in: loggerIds } } });
    if (found !== loggerIds.length) return { error: "Persona non valida" };
  }
  return { parentId, loggerIds };
}

export async function createClient(formData: FormData) {
  // Admin e super admin, o chi ha il permesso "Aggiungere clienti".
  const user = await requireWritableUser();
  if (!user) return READ_ONLY_ERROR;
  const isAdmin = isAdminRole(user.role);
  if (!isAdmin && !(await can(user, "clienti"))) return { error: "Non autorizzato" };

  const name = String(formData.get("name") ?? "").trim();
  const categories = formData.getAll("categories").map(String);
  if (!name) {
    return { error: "Il nome del cliente è obbligatorio" };
  }
  if (
    categories.some(
      (c) => !CLIENT_CATEGORIES.includes(c as (typeof CLIENT_CATEGORIES)[number])
    )
  ) {
    return { error: "Categoria non valida" };
  }
  // Chi non è admin aggiunge solo clienti semplici, aperti a tutti.
  const structure = isAdmin ? await parseClientStructure(formData) : { parentId: null, loggerIds: [] };
  if ("error" in structure) return structure;

  try {
    await prisma.client.create({
      data: {
        name,
        categories: categories.join(","),
        parentId: structure.parentId,
        loggers: { create: structure.loggerIds.map((userId) => ({ userId })) },
      },
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return { error: "Esiste già un cliente con questo nome" };
    }
    throw err;
  }
  revalidatePath("/clienti");
  revalidatePath("/ore");
}

export async function updateClient(clientId: string, formData: FormData) {
  await requireAdmin();

  const name = String(formData.get("name") ?? "").trim();
  const active = String(formData.get("active") ?? "true") === "true";
  const categories = formData.getAll("categories").map(String);

  if (!name) {
    return { error: "Il nome del cliente è obbligatorio" };
  }
  if (
    categories.some(
      (c) => !CLIENT_CATEGORIES.includes(c as (typeof CLIENT_CATEGORIES)[number])
    )
  ) {
    return { error: "Categoria non valida" };
  }
  const structure = await parseClientStructure(formData, clientId);
  if ("error" in structure) return structure;

  try {
    await prisma.client.update({
      where: { id: clientId },
      data: {
        name,
        active,
        categories: categories.join(","),
        parentId: structure.parentId,
        loggers: {
          deleteMany: {},
          create: structure.loggerIds.map((userId) => ({ userId })),
        },
      },
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return { error: "Esiste già un cliente con questo nome" };
    }
    throw err;
  }
  revalidatePath("/clienti");
  revalidatePath("/ore");
}

export async function deleteClient(clientId: string) {
  await requireAdmin();

  const [timeEntryCount, taskCount, childCount] = await Promise.all([
    prisma.timeEntry.count({ where: { clientId } }),
    prisma.task.count({ where: { clientId } }),
    prisma.client.count({ where: { parentId: clientId } }),
  ]);
  if (childCount > 0) {
    return { error: "Questo cliente ha delle voci collegate: spostale o eliminale prima." };
  }
  if (timeEntryCount + taskCount > 0) {
    return {
      error:
        "Questo cliente ha ore o task collegati: disattivalo invece di eliminarlo, per non perdere i dati.",
    };
  }

  await prisma.client.delete({ where: { id: clientId } });
  revalidatePath("/clienti");
  revalidatePath("/ore");
}

// --- Log ore su cliente/progetto ---

// Sostituisce interamente le ore loggate per il giorno indicato con quelle
// inviate dal form (una riga per cliente con ore > 0; tutte a zero = giornata
// svuotata). Un admin può farlo anche sul log di un altro membro.
export async function saveDailyTimeEntries(formData: FormData) {
  const user = await requireWritableUser();
  if (!user) return READ_ONLY_ERROR;

  const targetUserIdRaw = String(formData.get("userId") ?? "").trim();
  const targetUserId = targetUserIdRaw || user.id;
  if (targetUserId !== user.id && !isAdminRole(user.role)) {
    return { error: "Non autorizzato" };
  }

  const dateRaw = String(formData.get("date") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateRaw)) {
    return { error: "Data non valida" };
  }

  const clientIds = formData.getAll("clientId").map(String);
  const hoursRaw = formData.getAll("hours").map(String);

  const day = localDate(dateRaw);
  const nextDay = new Date(day);
  nextDay.setDate(nextDay.getDate() + 1);

  const entries = clientIds
    .map((clientId, i) => ({ clientId, hours: Number(hoursRaw[i]) }))
    .filter((e) => e.clientId && Number.isFinite(e.hours) && e.hours > 0);

  // Una giornata già registrata la corregge solo un admin (dalla scheda
  // membro): il form la nasconde, ma il vincolo va garantito anche qui.
  if (!isAdminRole(user.role)) {
    const alreadyLogged = await prisma.timeEntry.count({
      where: { userId: targetUserId, date: { gte: day, lt: nextDay } },
    });
    if (alreadyLogged > 0) {
      return { error: "Questa giornata è già registrata" };
    }
  }

  // Solo clienti su cui la persona può loggare (le voci riservate restano
  // a chi è indicato), più quelli che hanno già ore quel giorno: in modifica
  // un admin non deve perderle se nel frattempo il cliente è cambiato.
  const requestedIds = [...new Set(entries.map((e) => e.clientId))];
  if (requestedIds.length > 0) {
    const allowed = await prisma.client.findMany({
      where: {
        id: { in: requestedIds },
        OR: [
          loggableClientsWhere(targetUserId),
          { timeEntries: { some: { userId: targetUserId, date: { gte: day, lt: nextDay } } } },
        ],
      },
      select: { id: true },
    });
    if (allowed.length !== requestedIds.length) {
      return { error: "Non puoi loggare ore su uno dei clienti indicati" };
    }
  }

  await prisma.$transaction([
    prisma.timeEntry.deleteMany({
      where: { userId: targetUserId, date: { gte: day, lt: nextDay } },
    }),
    // Ore registrate: il giorno non è più "non lavorato".
    ...(entries.length > 0
      ? [prisma.dayNotWorked.deleteMany({ where: { userId: targetUserId, date: { gte: day, lt: nextDay } } })]
      : []),
    ...entries.map((e) =>
      prisma.timeEntry.create({
        data: {
          userId: targetUserId,
          clientId: e.clientId,
          date: day,
          hours: e.hours,
          description: "",
        },
      })
    ),
  ]);

  revalidatePath("/ore");
  revalidatePath(`/team/${targetUserId}`);
  revalidatePath("/");
}

// "Oggi non ho lavorato" nel log ore: segna (o toglie) una giornata da non
// registrare, senza promemoria né avvisi di ore mancanti. Non vale per una
// giornata che ha già ore. Un admin può farlo anche per un altro membro.
export async function setDayNotWorked(formData: FormData): Promise<ActionResult> {
  const user = await requireWritableUser();
  if (!user) return READ_ONLY_ERROR;

  const targetUserIdRaw = String(formData.get("userId") ?? "").trim();
  const targetUserId = targetUserIdRaw || user.id;
  if (targetUserId !== user.id && !isAdminRole(user.role)) {
    return { error: "Non autorizzato" };
  }
  const dateRaw = String(formData.get("date") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateRaw)) {
    return { error: "Data non valida" };
  }
  const notWorked = formData.get("notWorked") === "1";
  const day = localDate(dateRaw);
  const nextDay = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);

  if (notWorked) {
    if (!isWorkingDay(day)) {
      return { error: "È già un giorno non lavorativo (weekend o festivo)" };
    }
    const logged = await prisma.timeEntry.count({
      where: { userId: targetUserId, date: { gte: day, lt: nextDay } },
    });
    if (logged > 0) {
      return { error: "In questa giornata ci sono già ore registrate" };
    }
    await prisma.dayNotWorked.upsert({
      where: { userId_date: { userId: targetUserId, date: day } },
      create: { userId: targetUserId, date: day },
      update: {},
    });
  } else {
    await prisma.dayNotWorked.deleteMany({ where: { userId: targetUserId, date: { gte: day, lt: nextDay } } });
  }

  revalidatePath("/ore");
  revalidatePath(`/team/${targetUserId}`);
  revalidatePath("/");
}

// --- Import saldi e assenze (Impostazioni → Importa dati) ---

// Anteprima: cosa cambierebbe il file, senza scrivere niente.
export async function previewSaldiImport(
  text: string
): Promise<{ error: string } | { report: ImportReport }> {
  await requireSuperAdmin();
  const parsed = parseImportFile(text);
  if ("error" in parsed) return parsed;
  return { report: (await planImport(parsed.data)).report };
}

// Applica il file. Il piano si ricalcola qui, sul database di adesso: non si
// fida dell'anteprima mandata dal browser.
export async function applySaldiImport(
  text: string
): Promise<{ error: string } | { report: ImportReport }> {
  await requireSuperAdmin();
  const parsed = parseImportFile(text);
  if ("error" in parsed) return parsed;
  const plan = await planImport(parsed.data);
  await applyImport(plan);
  revalidatePath("/", "layout");
  return { report: plan.report };
}

// --- Task ---

// Campi del form task (nuovo e modifica), già validati.
type TaskFormData = {
  title: string;
  notes: string;
  clientId: string | null;
  status: string;
  priority: string | null;
  dueDate: Date | null;
};

function parseTaskForm(
  formData: FormData
): { error: string } | { data: TaskFormData; assigneeIds: string[] } {
  const title = String(formData.get("title") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim();
  const clientIdRaw = String(formData.get("clientId") ?? "").trim();
  const clientId = clientIdRaw && clientIdRaw !== "none" ? clientIdRaw : null;
  const status = String(formData.get("status") ?? "not_started");
  const priorityRaw = String(formData.get("priority") ?? "").trim();
  const priority = priorityRaw || null;
  const dueDateRaw = String(formData.get("dueDate") ?? "").trim();
  const assigneeIds = [...new Set(formData.getAll("assigneeIds").map(String))];

  if (!title) {
    return { error: "Il task è obbligatorio" };
  }
  if (!TASK_STATUSES.includes(status as (typeof TASK_STATUSES)[number])) {
    return { error: "Stato non valido" };
  }
  if (priority && !TASK_PRIORITIES.includes(priority as (typeof TASK_PRIORITIES)[number])) {
    return { error: "Priorità non valida" };
  }
  if (dueDateRaw && !/^\d{4}-\d{2}-\d{2}$/.test(dueDateRaw)) {
    return { error: "Scadenza non valida" };
  }

  return {
    data: {
      title,
      notes,
      clientId,
      status,
      priority,
      // localDate, non new Date(): una stringa data-only verrebbe letta come
      // mezzanotte UTC e mostrata un giorno prima nei fusi negativi.
      dueDate: dueDateRaw ? localDate(dueDateRaw) : null,
    },
    assigneeIds,
  };
}

export async function createTask(formData: FormData) {
  const user = await requireWritableUser();
  if (!user) return READ_ONLY_ERROR;

  const parsed = parseTaskForm(formData);
  if ("error" in parsed) return { error: parsed.error };
  const { data, assigneeIds } = parsed;

  const task = await prisma.task.create({
    data: {
      ...data,
      completedAt: data.status === "done" ? new Date() : null,
      assignees: {
        create: assigneeIds.map((userId) => ({ userId })),
      },
    },
  });

  revalidatePath("/task");
  after(() => notifyTaskAssigned(task.id, assigneeIds, user.id));
}

export async function updateTaskStatus(
  taskId: string,
  status: string
): Promise<ActionResult> {
  if (!(await requireWritableUser())) return READ_ONLY_ERROR;

  if (!TASK_STATUSES.includes(status as (typeof TASK_STATUSES)[number])) {
    return { error: "Stato non valido" };
  }

  const updated = await prisma.task.updateMany({
    where: { id: taskId },
    data: { status, completedAt: status === "done" ? new Date() : null },
  });
  if (updated.count === 0) return { error: "Task non trovato (forse è stato eliminato)" };
  revalidatePath("/task");
}

// Modifica dal pannello della riga: tutti i campi, assegnatari compresi.
export async function updateTask(taskId: string, formData: FormData): Promise<ActionResult> {
  const user = await requireWritableUser();
  if (!user) return READ_ONLY_ERROR;

  const parsed = parseTaskForm(formData);
  if ("error" in parsed) return { error: parsed.error };
  const { data, assigneeIds } = parsed;

  const current = await prisma.task.findUnique({
    where: { id: taskId },
    select: { status: true, completedAt: true, assignees: { select: { userId: true } } },
  });
  if (!current) return { error: "Task non trovato" };

  // completedAt fa partire il conto per l'eliminazione: si azzera solo se il
  // task esce da "done", e non si sposta se ci resta.
  const completedAt =
    data.status !== "done" ? null : current.status === "done" ? current.completedAt : new Date();

  await prisma.task.update({
    where: { id: taskId },
    data: {
      ...data,
      completedAt,
      assignees: {
        deleteMany: {},
        create: assigneeIds.map((userId) => ({ userId })),
      },
    },
  });

  revalidatePath("/task");
  // Avvisa solo chi è stato aggiunto adesso.
  const previous = new Set(current.assignees.map((a) => a.userId));
  const added = assigneeIds.filter((id) => !previous.has(id));
  if (added.length > 0) after(() => notifyTaskAssigned(taskId, added, user.id));
}

export async function deleteTask(taskId: string): Promise<ActionResult> {
  if (!(await requireWritableUser())) return READ_ONLY_ERROR;
  // I task sono condivisi: chiunque nel team li modifica e li elimina.
  const deleted = await prisma.task.deleteMany({ where: { id: taskId } });
  if (deleted.count === 0) return { error: "Task non trovato (forse è già stato eliminato)" };
  revalidatePath("/task");
}

// Svuota l'archivio dei task (completati da più di 30 giorni): solo super admin.
// I task archiviati sono comunque eliminati dal timer di conservazione dopo un anno.
export async function emptyTaskArchive(): Promise<ActionResult> {
  const user = await requireSuperAdmin();
  await purgeTaskArchive(user);
  revalidatePath("/task");
  return undefined;
}
