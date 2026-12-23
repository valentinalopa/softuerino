"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { saveDailyTimeEntries } from "@/lib/actions";
import { Input } from "@/components/ui/input";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { ChevronDownIcon, CopyIcon, SearchIcon, XIcon } from "lucide-react";
import { cn, normalizeSearch } from "@/lib/utils";
import { formatHours } from "@/lib/ore-utils";
import { LeavePageGuard } from "@/components/form/leave-page-guard";
import { submitKeepingValues } from "@/components/form/submit-keeping-values";
import { unexpectedErrorMessage } from "@/lib/action-error";
import { toast } from "@/lib/toast";


export function DailyHoursForm({
  dateValue,
  userId,
  clients,
  recentClientIds = [],
  existingHours,
  previousDay,
  doneHref,
  cancelHref,
}: {
  dateValue: string;
  // Utente su cui loggare: se stesso, o un altro membro quando un admin
  // modifica il log altrui.
  userId: string;
  clients: { id: string; name: string }[];
  // Clienti con ore negli ultimi giorni: in cima, così non vanno cercati.
  recentClientIds?: string[];
  existingHours: Record<string, number>;
  // Ultima giornata registrata, da copiare con un clic.
  previousDay?: { label: string; hours: Record<string, number> };
  // Dove tornare dopo un salvataggio in modalità modifica (rimuove ?edit=1).
  doneHref?: string;
  cancelHref?: string;
}) {
  const router = useRouter();
  const [hours, setHours] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      clients.map((c) => [c.id, existingHours[c.id] ? String(existingHours[c.id]) : ""])
    )
  );
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const normalizedQuery = normalizeSearch(query);
  const matches = (name: string) => !normalizedQuery || normalizeSearch(name).includes(normalizedQuery);
  const visibleCount = clients.filter((c) => matches(c.name)).length;
  const recent = new Set(recentClientIds);
  const recentClients = clients.filter((c) => recent.has(c.id));
  const otherClients = clients.filter((c) => !recent.has(c.id));
  // Titoletti solo se ci sono entrambi i gruppi e non si sta cercando.
  const showGroups = recentClients.length > 0 && otherClients.length > 0 && !normalizedQuery;
  // Con i recenti in cima, gli altri clienti restano chiusi finché non
  // servono: si aprono a mano, cercando o se hanno già ore.
  const [showOthers, setShowOthers] = useState(() =>
    otherClients.some((c) => existingHours[c.id])
  );
  const othersCollapsed = showGroups && !showOthers;

  // Copia: solo i clienti ancora nel form; le altre righe si svuotano.
  const copyable = previousDay
    ? Object.entries(previousDay.hours).filter(([id]) => clients.some((c) => c.id === id))
    : [];
  const copyTotal = copyable.reduce((sum, [, h]) => sum + h, 0);
  function copyPreviousDay() {
    const copied = Object.fromEntries(copyable);
    setHours(Object.fromEntries(clients.map((c) => [c.id, copied[c.id] ? String(copied[c.id]) : ""])));
    if (copyable.some(([id]) => !recent.has(id))) setShowOthers(true);
  }

  async function handleSubmit(formData: FormData) {
    setError(null);
    try {
      const result = await saveDailyTimeEntries(formData);
      if (result?.error) {
        setError(result.error);
        return;
      }
      toast(total > 0 ? `Giornata registrata: ${formatHours(total)}h` : "Giornata svuotata");
      if (doneHref) {
        router.push(doneHref);
      }
    } catch (error) {
      setError(unexpectedErrorMessage(error));
    }
  }

  const total = Object.values(hours).reduce(
    (sum, value) => sum + (Number(value) || 0),
    0
  );
  const dirty = clients.some((c) => (Number(hours[c.id]) || 0) !== (existingHours[c.id] ?? 0));

  return (
    <form onSubmit={submitKeepingValues(handleSubmit)} className="space-y-3">
      <LeavePageGuard dirty={dirty} description="Le ore scritte per questa giornata andranno perse." />
      <input type="hidden" name="date" value={dateValue} />
      <input type="hidden" name="userId" value={userId} />
      {copyable.length > 0 && total === 0 && (
        <Button type="button" variant="soft" size="sm" onClick={copyPreviousDay}>
          <CopyIcon />
          Come {previousDay!.label} · {formatHours(copyTotal)} h
        </Button>
      )}
      {clients.length > 0 && (
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            // "text", non "search": il browser aggiungerebbe una seconda X.
            type="text"
            role="searchbox"
            aria-label="Cerca cliente"
            placeholder="Cerca cliente…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            // Invio nel campo di ricerca non deve salvare la giornata.
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
              if (e.key === "Escape") setQuery("");
            }}
          />
          {query && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton size="icon-xs" aria-label="Cancella ricerca" onClick={() => setQuery("")}>
                <XIcon />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
      )}
      <div className="divide-y overflow-hidden surface">
        {[
          { label: "Usati di recente", items: recentClients },
          { label: "Altri clienti", items: otherClients },
        ].map((group) => [
          showGroups && group.items.length > 0 && (
            group.label === "Altri clienti" && othersCollapsed ? (
              <button
                key={group.label}
                type="button"
                onClick={() => setShowOthers(true)}
                className="flex w-full items-center justify-between bg-muted/40 px-4 py-2.5 text-left text-sm text-muted-foreground transition-colors duration-ds hover:bg-muted hover:text-foreground"
              >
                Mostra gli altri {group.items.length} clienti
                <ChevronDownIcon className="size-4" aria-hidden />
              </button>
            ) : (
              <p
                key={group.label}
                className="bg-muted/40 px-4 py-1.5 text-xs font-medium text-muted-foreground"
              >
                {group.label}
              </p>
            )
          ),
          ...group.items.map((client) => (
            // Le righe filtrate si nascondono ma restano nel form: il
            // salvataggio sostituisce l'intera giornata e le loro ore non
            // devono sparire.
            <div
              key={client.id}
              className={cn(
                "flex items-center justify-between gap-3 px-4 py-2",
                (!matches(client.name) || (othersCollapsed && !recent.has(client.id))) && "hidden"
              )}
            >
              <label htmlFor={`hours-${client.id}`} className="text-sm font-medium">
                {client.name}
              </label>
              <div className="flex items-center gap-2">
                <input type="hidden" name="clientId" value={client.id} />
                <Input
                  id={`hours-${client.id}`}
                  type="number"
                  // Su telefono il tastierino con la virgola.
                  inputMode="decimal"
                  name="hours"
                  min="0"
                  step="0.25"
                  placeholder="0"
                  className="h-8 w-24 text-right"
                  value={hours[client.id]}
                  onChange={(e) =>
                    setHours((prev) => ({ ...prev, [client.id]: e.target.value }))
                  }
                />
              </div>
            </div>
          )),
        ])}
        {clients.length > 0 && visibleCount === 0 && (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
            Nessun cliente corrisponde a &ldquo;{query.trim()}&rdquo;.
          </p>
        )}
        {clients.length === 0 && (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
            Nessun cliente attivo su cui loggare.
          </p>
        )}
      </div>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {/* Totale e Salva restano visibili mentre si scorre una lista lunga. */}
      <div className="surface sticky bottom-4 z-10 flex items-center justify-between px-4 py-3 shadow-md">
        <span className="text-sm text-muted-foreground">
          Totale <span className="ml-1 text-lg font-semibold text-foreground tabular-nums">{formatHours(total)} h</span>
        </span>
        <div className="flex items-center gap-2">
          {cancelHref && (
            <Link
              href={cancelHref}
              className={buttonVariants({ variant: "ghost" })}
            >
              Annulla
            </Link>
          )}
          <Button type="submit" disabled={!dirty}>
            Salva
          </Button>
        </div>
      </div>
    </form>
  );
}
