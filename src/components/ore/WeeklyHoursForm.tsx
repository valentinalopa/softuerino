"use client";

import { Fragment, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDownIcon } from "lucide-react";
import { saveWeekTimeEntries } from "@/lib/actions";
import { LeavePageGuard } from "@/components/form/leave-page-guard";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatHours } from "@/lib/ore-utils";
import { unexpectedErrorMessage } from "@/lib/action-error";
import { toast } from "@/lib/toast";

export type WeekDayColumn = {
  key: string; // YYYY-MM-DD
  weekday: string; // "Lun"
  dayNumber: number;
  // Si può scrivere: giornata non ancora registrata (o admin), non futura.
  editable: boolean;
  // Perché non si scrive o non va registrata: "Registrata", "Ferie", "Festività"…
  note?: string;
  isToday: boolean;
};

// Griglia clienti × giorni della vista settimana: per recuperare più giornate
// arretrate da una schermata sola. Salva solo le giornate toccate.
export function WeeklyHoursForm({
  userId,
  days,
  clients,
  recentClientIds,
  existingHours,
}: {
  userId: string;
  days: WeekDayColumn[];
  clients: { id: string; name: string }[];
  recentClientIds: string[];
  // existingHours[dayKey][clientId]
  existingHours: Record<string, Record<string, number>>;
}) {
  const router = useRouter();
  const initial = () =>
    Object.fromEntries(
      days.map((d) => [
        d.key,
        Object.fromEntries(clients.map((c) => [c.id, existingHours[d.key]?.[c.id] ? String(existingHours[d.key][c.id]) : ""])),
      ])
    ) as Record<string, Record<string, string>>;
  const [hours, setHours] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const recent = new Set(recentClientIds);
  const withHours = new Set(Object.values(existingHours).flatMap((byClient) => Object.keys(byClient)));
  const recentClients = clients.filter((c) => recent.has(c.id) || withHours.has(c.id));
  const otherClients = clients.filter((c) => !recent.has(c.id) && !withHours.has(c.id));
  const [showOthers, setShowOthers] = useState(recentClients.length === 0);

  // Su telefono si compila un giorno alla volta: si parte dal primo da fare.
  const [dayKey, setDayKey] = useState(
    () => (days.find((d) => d.editable && d.note === "Da fare") ?? days.find((d) => d.isToday) ?? days[0]).key
  );
  const day = days.find((d) => d.key === dayKey) ?? days[0];

  const setHour = (key: string, clientId: string, value: string) =>
    setHours((prev) => ({ ...prev, [key]: { ...prev[key], [clientId]: value } }));

  const dayTotal = (key: string) =>
    Object.values(hours[key] ?? {}).reduce((sum, v) => sum + (Number(v) || 0), 0);
  const dirtyDays = days.filter(
    (d) =>
      d.editable &&
      clients.some((c) => (Number(hours[d.key][c.id]) || 0) !== (existingHours[d.key]?.[c.id] ?? 0))
  );
  const weekTotal = days.reduce((sum, d) => sum + dayTotal(d.key), 0);

  async function save() {
    setError(null);
    setPending(true);
    try {
      const result = await saveWeekTimeEntries({
        userId,
        days: dirtyDays.map((d) => ({
          date: d.key,
          entries: clients
            .map((c) => ({ clientId: c.id, hours: Number(hours[d.key][c.id]) || 0 }))
            .filter((e) => e.hours > 0),
        })),
      });
      if (result?.error) {
        setError(result.error);
        return;
      }
      toast(dirtyDays.length === 1 ? "Giornata registrata" : `${dirtyDays.length} giornate registrate`);
      router.refresh();
    } catch (err) {
      setError(unexpectedErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  function row(client: { id: string; name: string }) {
    return (
      <tr key={client.id} className="border-t">
        <th scope="row" className="max-w-24 truncate py-2 pr-1 pl-3 text-left font-medium sm:max-w-56 sm:px-4">
          {client.name}
        </th>
        {days.map((d) => {
          const value = hours[d.key][client.id];
          return (
            <td key={d.key} className={cn("px-0.5 py-1.5 text-center sm:px-1", !d.editable && "bg-muted/30")}>
              {d.editable ? (
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.25"
                  placeholder="–"
                  aria-label={`${client.name}, ${d.weekday} ${d.dayNumber}`}
                  value={value}
                  onChange={(e) => setHour(d.key, client.id, e.target.value)}
                  className="h-8 w-full min-w-9 rounded-md border border-input bg-transparent px-1.5 text-center text-base tabular-nums outline-none transition-colors placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
              ) : (
                <span className="text-sm text-muted-foreground tabular-nums">
                  {value ? formatHours(Number(value)) : ""}
                </span>
              )}
            </td>
          );
        })}
      </tr>
    );
  }

  return (
    <div className="space-y-3">
      <LeavePageGuard dirty={dirtyDays.length > 0} description="Le ore scritte per questa settimana andranno perse." />
      {/* Telefono: cinque giorni in riga e i clienti di quello scelto. Le ore
          scritte negli altri giorni restano, il salvataggio è uno solo. */}
      <div className="space-y-3 sm:hidden">
        <div className="surface grid grid-cols-5 gap-1 p-1" role="group" aria-label="Giorno">
          {days.map((d) => {
            const total = dayTotal(d.key);
            const selected = d.key === day.key;
            return (
              <button
                key={d.key}
                type="button"
                aria-pressed={selected}
                onClick={() => setDayKey(d.key)}
                className={cn(
                  "flex min-w-0 flex-col items-center rounded-lg px-0.5 py-1.5 transition-colors duration-ds outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  selected ? "bg-primary-soft text-primary-soft-foreground" : "hover:bg-muted"
                )}
              >
                <span className={cn("text-2xs", !selected && "text-muted-foreground")}>{d.isToday ? "Oggi" : d.weekday}</span>
                <span className="text-base font-semibold tabular-nums">{d.dayNumber}</span>
                <span className={cn("h-4 max-w-full truncate text-2xs", !selected && "text-muted-foreground")}>
                  {total > 0 ? `${formatHours(total)} h` : (d.note ?? "")}
                </span>
              </button>
            );
          })}
        </div>
        <div className="surface divide-y overflow-hidden">
          {[...recentClients, ...(showOthers ? otherClients : [])].map((client) => {
            const value = hours[day.key][client.id];
            const id = `week-${day.key}-${client.id}`;
            return (
              <div key={client.id} className="flex items-center justify-between gap-3 px-4 py-2">
                <label htmlFor={day.editable ? id : undefined} className="min-w-0 text-sm font-medium">
                  {client.name}
                </label>
                {day.editable ? (
                  <Input
                    id={id}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.25"
                    placeholder="0"
                    className="w-24 shrink-0 text-right"
                    value={value}
                    onChange={(e) => setHour(day.key, client.id, e.target.value)}
                  />
                ) : (
                  <span className="flex h-9 items-center text-sm text-muted-foreground tabular-nums">
                    {value ? `${formatHours(Number(value))} h` : "–"}
                  </span>
                )}
              </div>
            );
          })}
          {otherClients.length > 0 && !showOthers && (
            <button
              type="button"
              onClick={() => setShowOthers(true)}
              className="flex w-full items-center justify-between bg-muted/40 px-4 py-2.5 text-left text-sm text-muted-foreground transition-colors duration-ds hover:bg-muted hover:text-foreground"
            >
              Mostra gli altri {otherClients.length} clienti
              <ChevronDownIcon className="size-4" aria-hidden />
            </button>
          )}
          {clients.length === 0 && (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">Nessun cliente attivo su cui loggare.</p>
          )}
        </div>
      </div>

      <div className="hidden surface overflow-x-auto sm:block">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th className="px-3 py-2 text-left sm:px-4">
                <span className="sr-only">Cliente</span>
              </th>
              {days.map((d) => (
                <th key={d.key} scope="col" className={cn("w-[12%] px-1 py-2 text-center font-normal", !d.editable && "bg-muted/30")}>
                  <span className="block text-xs text-muted-foreground">{d.weekday}</span>
                  <span
                    className={cn(
                      "mx-auto mt-0.5 flex size-7 items-center justify-center rounded-full text-sm font-semibold tabular-nums",
                      d.isToday && "bg-primary text-primary-foreground"
                    )}
                  >
                    {d.dayNumber}
                  </span>
                  <span className="block h-4 truncate text-2xs text-muted-foreground">{d.note ?? ""}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {recentClients.map(row)}
            {otherClients.length > 0 && recentClients.length > 0 && !showOthers && (
              <tr className="border-t">
                <td colSpan={days.length + 1} className="p-0">
                  <button
                    type="button"
                    onClick={() => setShowOthers(true)}
                    className="flex w-full items-center justify-between bg-muted/40 px-4 py-2.5 text-left text-sm text-muted-foreground transition-colors duration-ds hover:bg-muted hover:text-foreground"
                  >
                    Mostra gli altri {otherClients.length} clienti
                    <ChevronDownIcon className="size-4" aria-hidden />
                  </button>
                </td>
              </tr>
            )}
            {showOthers && otherClients.map((c) => <Fragment key={c.id}>{row(c)}</Fragment>)}
            {clients.length === 0 && (
              <tr>
                <td colSpan={days.length + 1} className="px-4 py-6 text-center text-muted-foreground">
                  Nessun cliente attivo su cui loggare.
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="border-t bg-muted/30">
              <th scope="row" className="px-3 py-2 text-left text-xs font-medium text-muted-foreground sm:px-4">
                Totale
              </th>
              {days.map((d) => (
                <td key={d.key} className="px-1 py-2 text-center text-sm font-semibold tabular-nums">
                  {dayTotal(d.key) ? formatHours(dayTotal(d.key)) : <span className="text-muted-foreground">–</span>}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="surface sticky bottom-4 z-10 flex items-center justify-between gap-3 px-4 py-3 shadow-md">
        <span className="text-sm text-muted-foreground">
          Settimana <span className="ml-1 text-lg font-semibold text-foreground tabular-nums">{formatHours(weekTotal)} h</span>
        </span>
        <Button type="button" onClick={save} disabled={dirtyDays.length === 0 || pending}>
          {dirtyDays.length > 1 ? `Salva ${dirtyDays.length} giornate` : "Salva"}
        </Button>
      </div>
    </div>
  );
}
