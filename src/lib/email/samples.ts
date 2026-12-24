import "server-only";
import {
  eventInviteEmail,
  eventMentionEmail,
  leaveMentionEmail,
  leaveDecisionEmail,
  smtpTestEmail,
  taskAssignedEmail,
  licenseExpiryEmail,
  newLeaveRequestEmail,
  accountRequestEmail,
  hoursReminderEmail,
  type Mail,
  type Recipient,
} from "@/lib/email/templates";

// Email di esempio per l'anteprima e le prove di Sistema → Email: stessi
// template delle notifiche vere, con dati inventati.

export const SAMPLE_KINDS = ["smtp", "newleave", "leave", "account", "event", "eventtag", "leavetag", "task", "hours", "license"] as const;
export type SampleKind = (typeof SAMPLE_KINDS)[number];

export const SAMPLE_LABELS: Record<SampleKind, string> = {
  smtp: "Email di prova SMTP",
  newleave: "Nuova richiesta da approvare",
  account: "Richiesta di nuovo utente",
  leave: "Esito di una richiesta",
  event: "Invito a un evento",
  eventtag: "Tag in un evento",
  leavetag: "Tag nella nota di un'assenza",
  task: "Task assegnato",
  hours: "Promemoria ore (19:00)",
  license: "Licenza in scadenza",
};

function inDays(n: number, hour = 0) {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return d;
}

export function buildSample(kind: SampleKind, recipient: Recipient, appUrl: string): Mail {
  switch (kind) {
    case "smtp":
      return smtpTestEmail(recipient, appUrl);
    case "newleave":
      return newLeaveRequestEmail(recipient, appUrl, {
        requester: "Mario Rossi (esempio)",
        type: "ferie",
        status: "pending",
        startDate: inDays(14),
        endDate: inDays(18),
        hours: null,
        startTime: null,
        endTime: null,
        note: "Vacanza già prenotata.",
        path: "/richieste?vista=da-approvare",
      });
    case "account":
      return accountRequestEmail(recipient, appUrl, {
        firstName: "Mario",
        lastName: "Rossi (esempio)",
        email: "m.rossi@esempio.it",
        department: "COM",
        requester: "Giulia Cadeddu",
        note: "Inizia lunedì, serve anche l'accesso al cloud.",
      });
    case "leave":
      return leaveDecisionEmail(recipient, appUrl, {
        type: "ferie",
        status: "approved",
        startDate: inDays(14),
        endDate: inDays(18),
        hours: null,
      })!;
    case "event":
      return eventInviteEmail(recipient, appUrl, {
        title: "Riunione di team (esempio)",
        startAt: inDays(7, 10),
        endAt: inDays(7, 11),
        location: "Sala riunioni",
        description: "Punto sui progetti della settimana.\nPortate gli aggiornamenti dei vostri task.",
      });
    case "eventtag":
      return eventMentionEmail(recipient, appUrl, {
        id: "esempio",
        author: "Giulia Cadeddu",
        title: "Shooting prodotto (esempio)",
        startAt: inDays(7, 10),
        endAt: inDays(7, 13),
        location: "Studio",
        description: `@${recipient.name} porti tu le luci?`,
      });
    case "leavetag":
      return leaveMentionEmail(recipient, appUrl, {
        person: "Mario Rossi (esempio)",
        type: "assenza",
        status: "approved",
        startDate: inDays(0),
        endDate: inDays(1),
        startTime: null,
        endTime: null,
        note: null,
      });
    case "task":
      return taskAssignedEmail(recipient, appUrl, {
        title: "Preparare il preventivo (esempio)",
        clientName: "Cliente di esempio",
        dueDate: inDays(10),
        priority: "high",
      });
    case "hours":
      return hoursReminderEmail(recipient, appUrl, { date: inDays(0) });
    case "license":
      return licenseExpiryEmail(recipient, appUrl, {
        licenseId: "esempio",
        name: "Breakdance (esempio)",
        kind: "licenza",
        departments: "IT, COM",
        vendor: "Soflyy",
        activations: "2 su 3",
        secrets: ["chiave", "account"],
        expiresAt: inDays(7),
        daysLeft: 7,
      });
  }
}
