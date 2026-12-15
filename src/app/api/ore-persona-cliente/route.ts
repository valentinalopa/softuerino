import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/auth/session";
import { dateKey } from "@/lib/attendance-utils";
import { formatAmount } from "@/lib/leave-format";

// Ore di una persona su un cliente in un periodo, in CSV: una riga per ogni
// ore loggate (data, voce, ore, descrizione) e il totale in fondo. Se il
// cliente ha delle voci (es. "Organizzazione IT"), le loro ore sono comprese
// e la colonna Voce dice dove sono state loggate. Stesso formato degli altri
// export (";", virgola decimale, BOM per Excel).

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseDay(value: string | null): Date | null {
  if (!value || !DAY_RE.test(value)) return null;
  const day = new Date(`${value}T00:00:00`);
  return Number.isNaN(day.getTime()) || dateKey(day) !== value ? null : day;
}

function badRequest(message: string) {
  return new Response(message, { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

function slug(value: string) {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export async function GET(request: Request) {
  await requireAdmin();
  const params = new URL(request.url).searchParams;
  const userId = params.get("userId") ?? "";
  const clientId = params.get("clientId") ?? "";
  const from = parseDay(params.get("from"));
  const to = parseDay(params.get("to"));

  if (!from || !to) return badRequest("Date non valide");
  if (from > to) return badRequest("La data di inizio è successiva a quella di fine");

  const [user, client] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
    prisma.client.findUnique({
      where: { id: clientId },
      select: { name: true, children: { select: { id: true } } },
    }),
  ]);
  if (!user) return badRequest("Persona non trovata");
  if (!client) return badRequest("Cliente non trovato");

  const dayAfterTo = new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1);
  const entries = await prisma.timeEntry.findMany({
    where: {
      userId,
      clientId: { in: [clientId, ...client.children.map((c) => c.id)] },
      date: { gte: from, lt: dayAfterTo },
    },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
    select: { date: true, hours: true, description: true, clientId: true, client: { select: { name: true } } },
  });

  const total = entries.reduce((sum, e) => sum + e.hours, 0);
  const formatDay = (d: Date) => d.toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit", year: "numeric" });
  const lines = [
    ["Persona", user.name],
    ["Cliente", client.name],
    ["Periodo", `${formatDay(from)} - ${formatDay(to)}`],
    ["Totale (h)", formatAmount(total)],
    [],
    ["Data", "Voce", "Ore", "Descrizione"],
    ...entries.map((e) => [
      formatDay(e.date),
      e.clientId === clientId ? "Ore dirette" : e.client.name,
      formatAmount(e.hours),
      e.description,
    ]),
    ...(entries.length > 0 ? [["Totale", "", formatAmount(total), ""]] : [["Nessuna ora nel periodo", "", "", ""]]),
  ];
  const escape = (value: string) => (/[";\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  const csv = "﻿" + lines.map((line) => line.map(escape).join(";")).join("\r\n") + "\r\n";
  const filename = `ore-${slug(user.name)}-${slug(client.name)}-${dateKey(from)}_${dateKey(to)}.csv`;

  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
