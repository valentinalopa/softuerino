import "server-only";
import { prisma } from "@/lib/prisma";
import { CLIENT_CONTACT_KINDS, type ClientContactKind } from "@/lib/constants";

// Contatti dei clienti (email, telefoni): letti e scritti solo dagli admin.
// Il form invia righe ripetute contactKind / contactValue / contactLabel;
// l'ordine delle righe è l'ordine di visualizzazione. Le righe vuote si
// scartano.

const MAX_CONTACTS = 30;
const MAX_LENGTH = 200;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9\s().\/-]+$/;

export type ClientContactInput = { kind: ClientContactKind; value: string; label: string };

export function parseClientContacts(formData: FormData): { error: string } | { contacts: ClientContactInput[] } {
  const kinds = formData.getAll("contactKind").map(String);
  const values = formData.getAll("contactValue").map(String);
  const labels = formData.getAll("contactLabel").map(String);

  const contacts: ClientContactInput[] = [];
  for (let i = 0; i < kinds.length; i++) {
    const kind = kinds[i];
    const value = (values[i] ?? "").trim();
    const label = (labels[i] ?? "").trim();
    if (!value) continue;
    if (!CLIENT_CONTACT_KINDS.includes(kind as ClientContactKind)) return { error: "Tipo di contatto non valido" };
    if (value.length > MAX_LENGTH || label.length > MAX_LENGTH) return { error: "Contatto troppo lungo" };
    if (kind === "email" && !EMAIL_RE.test(value)) return { error: `Email non valida: ${value}` };
    if (kind === "phone" && (!PHONE_RE.test(value) || value.replace(/\D/g, "").length < 5)) {
      return { error: `Numero di telefono non valido: ${value}` };
    }
    contacts.push({ kind: kind as ClientContactKind, value: kind === "email" ? value.toLowerCase() : value, label });
  }
  if (contacts.length > MAX_CONTACTS) return { error: `Al massimo ${MAX_CONTACTS} contatti per cliente` };
  return { contacts };
}

// Sostituisce tutti i contatti del cliente con quelli del form.
export async function replaceClientContacts(clientId: string, contacts: ClientContactInput[]) {
  await prisma.$transaction([
    prisma.clientContact.deleteMany({ where: { clientId } }),
    prisma.clientContact.createMany({
      data: contacts.map((c, position) => ({ clientId, ...c, position })),
    }),
  ]);
}
