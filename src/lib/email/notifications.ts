import "server-only";
import { prisma } from "@/lib/prisma";
import { getEmailSettings, sendMail } from "@/lib/email/mailer";
import { isAdminRole, isSensitiveLeave } from "@/lib/constants";
import { approversOf } from "@/lib/permissions";
import { maskLeaveForViewer } from "@/lib/leave-privacy";
import { newMentionIds } from "@/lib/mentions";
import {
  eventMentionEmail,
  leaveMentionEmail,
  eventInviteEmail,
  leaveDecisionEmail,
  newLeaveRequestEmail,
  accountRequestEmail,
  accountRequestOutcomeEmail,
  taskAssignedEmail,
  type Mail,
  type Recipient,
} from "@/lib/email/templates";

// Notifiche email: "best effort". Vanno chiamate dentro after(), a scrittura
// già avvenuta: non rallentano la risposta e un SMTP rotto non fa fallire
// l'azione. Gli errori finiscono solo nel log del servizio.
// Una email per destinatario (nessuno vede gli indirizzi degli altri), solo a
// utenti attivi e mai a chi ha compiuto l'azione. I testi sono in templates.ts.

async function deliver(recipients: Recipient[], build: (recipient: Recipient, appUrl: string) => Mail | null) {
  try {
    const settings = await getEmailSettings();
    if (!settings?.enabled || recipients.length === 0) return;
    await Promise.all(
      recipients.map(async (recipient) => {
        const mail = build(recipient, settings.appUrl);
        if (!mail) return;
        try {
          await sendMail(settings, mail);
        } catch (err) {
          console.error(`[email] invio a ${recipient.email} fallito:`, err);
        }
      })
    );
  } catch (err) {
    console.error("[email] notifica non inviata:", err);
  }
}

async function activeRecipients(userIds: string[], excludeUserId: string) {
  const ids = userIds.filter((id) => id !== excludeUserId);
  if (ids.length === 0) return [];
  return prisma.user.findMany({
    where: { id: { in: ids }, active: true },
    select: { name: true, email: true },
  });
}

// Esito di una richiesta di assenza, a chi l'ha fatta.
export async function notifyLeaveDecision(requestId: string, actorId: string) {
  const request = await prisma.leaveRequest.findUnique({
    where: { id: requestId },
    select: { userId: true, type: true, status: true, startDate: true, endDate: true, hours: true, decisionNote: true },
  });
  if (!request) return;
  await deliver(await activeRecipients([request.userId], actorId), (recipient, appUrl) =>
    leaveDecisionEmail(recipient, appUrl, request)
  );
}

// Chi va avvisato delle richieste di assenza di una persona: i responsabili
// ferie (scelti in Ruoli e permessi) e chi può approvarle (es. i
// responsabili del reparto). Mai la persona stessa né chi ha fatto l'azione.
async function leaveWatchers(userId: string, type: string, actorId: string) {
  const [approvers, notified] = await Promise.all([
    approversOf(userId),
    prisma.user.findMany({ where: { leaveNotify: true }, select: { id: true } }),
  ]);
  const ids = [...new Set([...approvers, ...notified.map((u) => u.id)])].filter(
    (id) => id !== userId && id !== actorId
  );
  return (
    await prisma.user.findMany({
      where: { id: { in: ids }, active: true },
      select: { name: true, email: true, role: true },
    })
  )
    // Malattia e permesso 104 sono dati sanitari: l'avviso va solo ad admin e
    // super admin.
    .filter((r) => !isSensitiveLeave(type) || isAdminRole(r.role));
}

type LeaveSnapshot = {
  userId: string;
  type: string;
  status: string;
  startDate: Date;
  endDate: Date;
  hours: number | null;
  startTime: string | null;
  endTime: string | null;
  note: string | null;
  user: { name: string };
};

const LEAVE_SNAPSHOT_SELECT = {
  userId: true,
  type: true,
  status: true,
  startDate: true,
  endDate: true,
  hours: true,
  startTime: true,
  endTime: true,
  note: true,
  user: { select: { name: true } },
} as const;

// Nuova richiesta di assenza (o richiesta in attesa modificata da chi l'ha
// fatta): a chi deve approvarla e ai responsabili ferie.
export async function notifyNewLeaveRequest(requestId: string, actorId: string, change?: "modificata") {
  const request = await prisma.leaveRequest.findUnique({
    where: { id: requestId },
    select: LEAVE_SNAPSHOT_SELECT,
  });
  if (!request || (request.status !== "pending" && request.status !== "registrata")) return;
  const recipients = await leaveWatchers(request.userId, request.type, actorId);
  // Admin e responsabili: la scheda "Da approvare" di Richieste (ognuno vede
  // quelle che può decidere).
  await deliver(recipients, (recipient, appUrl) =>
    newLeaveRequestEmail(recipient, appUrl, {
      ...request,
      requester: request.user.name,
      path: "/richieste?vista=da-approvare",
      change,
    })
  );
}

// Richiesta in attesa ritirata da chi l'aveva fatta: non serve più deciderla.
// La riga è già cancellata, quindi arrivano i dati letti prima.
export async function notifyLeaveWithdrawn(request: LeaveSnapshot, actorId: string) {
  const recipients = await leaveWatchers(request.userId, request.type, actorId);
  await deliver(recipients, (recipient, appUrl) =>
    newLeaveRequestEmail(recipient, appUrl, {
      ...request,
      requester: request.user.name,
      path: "/richieste?vista=da-approvare",
      change: "ritirata",
    })
  );
}

export { LEAVE_SNAPSHOT_SELECT };

// Richiesta di un nuovo utente: a chi gestisce gli account (Ruoli e
// permessi); se nessuno è indicato, a tutti i super admin.
export async function notifyAccountRequest(requestId: string) {
  const request = await prisma.accountRequest.findUnique({
    where: { id: requestId },
    include: { department: { select: { name: true } }, requestedBy: { select: { id: true, name: true } } },
  });
  if (!request) return;
  const chosen = await prisma.user.findMany({
    where: { active: true, accountNotify: true },
    select: { id: true, name: true, email: true },
  });
  const recipients = (
    chosen.length > 0
      ? chosen
      : await prisma.user.findMany({
          where: { active: true, role: "super_admin" },
          select: { id: true, name: true, email: true },
        })
  ).filter((r) => r.id !== request.requestedById);
  await deliver(recipients, (recipient, appUrl) =>
    accountRequestEmail(recipient, appUrl, {
      firstName: request.firstName,
      lastName: request.lastName,
      email: request.email,
      department: request.department?.name ?? null,
      requester: request.requestedBy?.name ?? "Qualcuno",
      note: request.note,
    })
  );
}

// Esito della richiesta di nuovo utente, a chi l'ha fatta.
export async function notifyAccountRequestOutcome(requestId: string, actorId: string) {
  const request = await prisma.accountRequest.findUnique({ where: { id: requestId } });
  if (!request?.requestedById) return;
  await deliver(await activeRecipients([request.requestedById], actorId), (recipient, appUrl) =>
    accountRequestOutcomeEmail(recipient, appUrl, request)
  );
}

// Invito a un evento del calendario, ai partecipanti.
export async function notifyEventInvite(eventId: string, participantIds: string[], actorId: string) {
  const event = await prisma.calendarEvent.findUnique({
    where: { id: eventId },
    select: { title: true, startAt: true, endAt: true, location: true, description: true },
  });
  if (!event) return;
  await deliver(await activeRecipients(participantIds, actorId), (recipient, appUrl) =>
    eventInviteEmail(recipient, appUrl, event)
  );
}

// Tag nella descrizione di un evento (@Nome Cognome): solo a chi è stato
// taggato adesso. Chi riceve già l'invito per la stessa modifica no: la
// descrizione è già lì dentro.
export async function notifyEventMentions(
  eventId: string,
  actorId: string,
  { previousDescription, alreadyInvited }: { previousDescription: string | null; alreadyInvited: string[] }
) {
  const event = await prisma.calendarEvent.findUnique({
    where: { id: eventId },
    select: { id: true, title: true, startAt: true, endAt: true, location: true, description: true },
  });
  if (!event?.description?.includes("@")) return;
  const people = await prisma.user.findMany({ where: { active: true }, select: { id: true, name: true } });
  const tagged = newMentionIds(event.description, previousDescription, people).filter(
    (id) => !alreadyInvited.includes(id)
  );
  const author = people.find((p) => p.id === actorId)?.name ?? "Qualcuno";
  await deliver(await activeRecipients(tagged, actorId), (recipient, appUrl) =>
    eventMentionEmail(recipient, appUrl, { ...event, author })
  );
}

// Tag nella nota di un'assenza: chi è taggato sa chi manca e quando. Malattia
// e 104 restano riservati: a chi non è admin arrivano come "assenza" e senza il
// testo della nota, che potrebbe dirne il motivo. watchersNotified: chi segue le
// richieste ha appena ricevuto la nota con un'altra email, non gliene serve una
// seconda.
export async function notifyLeaveMentions(
  requestId: string,
  actorId: string,
  { previousNote = null, watchersNotified }: { previousNote?: string | null; watchersNotified: boolean }
) {
  const request = await prisma.leaveRequest.findUnique({ where: { id: requestId }, select: LEAVE_SNAPSHOT_SELECT });
  if (!request?.note?.includes("@")) return;
  const people = await prisma.user.findMany({
    where: { active: true },
    select: { id: true, name: true, email: true, role: true },
  });
  const tagged = new Set(newMentionIds(request.note, previousNote, people));
  const watchers = watchersNotified
    ? new Set((await leaveWatchers(request.userId, request.type, actorId)).map((w) => w.email))
    : new Set<string>();
  const recipients = people.filter(
    (p) => tagged.has(p.id) && p.id !== actorId && p.id !== request.userId && !watchers.has(p.email)
  );
  await Promise.all(
    recipients.map((person) => {
      const visible = maskLeaveForViewer(request, person);
      const masked = visible.type !== request.type;
      return deliver([person], (recipient, appUrl) =>
        leaveMentionEmail(recipient, appUrl, {
          ...visible,
          note: masked ? null : request.note,
          person: request.user.name,
        })
      );
    })
  );
}

// Task assegnato, agli assegnatari.
export async function notifyTaskAssigned(taskId: string, assigneeIds: string[], actorId: string) {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: { title: true, dueDate: true, priority: true, client: { select: { name: true } } },
  });
  if (!task) return;
  await deliver(await activeRecipients(assigneeIds, actorId), (recipient, appUrl) =>
    taskAssignedEmail(recipient, appUrl, { ...task, clientName: task.client?.name ?? null })
  );
}
