"use client";

import { useState, useTransition } from "react";
import { Check, X } from "lucide-react";
import { updateLeaveStatus } from "@/lib/actions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { unexpectedErrorMessage } from "@/lib/action-error";
import { toast } from "@/lib/toast";

// Stesso limite del service (DECISION_NOTE_MAX): qui solo per il contatore, la
// regola vera la applica il server.
const NOTE_MAX = 500;

export function ApproveRejectActions({ requestId, version }: { requestId: string; version?: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Decisione da confermare: chi ha fatto la richiesta viene avvisato subito,
  // quindi si conferma prima invece di poter annullare dopo.
  const [decision, setDecision] = useState<"approved" | "rejected" | null>(null);
  const [note, setNote] = useState("");

  function choose(next: "approved" | "rejected" | null) {
    setError(null);
    setDecision(next);
  }

  function handle(status: "approved" | "rejected") {
    setError(null);
    startTransition(async () => {
      try {
        const result = await updateLeaveStatus(requestId, status, version, note);
        if (result?.error) {
          setError(result.error);
        } else {
          toast(status === "approved" ? "Richiesta approvata" : "Richiesta rifiutata");
        }
      } catch (error) {
        setError(unexpectedErrorMessage(error));
      }
    });
  }

  if (decision) {
    const rejecting = decision === "rejected";
    return (
      <div
        role="group"
        aria-label={rejecting ? "Conferma rifiuto" : "Conferma approvazione"}
        className="flex w-72 max-w-full flex-col gap-2"
        onKeyDown={(e) => {
          if (e.key === "Escape" && !pending) choose(null);
        }}
      >
        <Textarea
          // Rifiuto: il cursore va sul motivo. Approvazione: sul pulsante.
          autoFocus={rejecting}
          aria-label={rejecting ? "Motivo del rifiuto (facoltativo)" : "Nota (facoltativa)"}
          placeholder={rejecting ? "Motivo del rifiuto (facoltativo)" : "Nota (facoltativa)"}
          className="min-h-16 px-3 py-2 text-sm"
          maxLength={NOTE_MAX}
          value={note}
          disabled={pending}
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="flex items-center justify-end gap-2">
          {note.length > 0 && (
            <span className="mr-auto text-xs text-muted-foreground tabular-nums">
              {note.length}/{NOTE_MAX}
            </span>
          )}
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => choose(null)}>
            Annulla
          </Button>
          <Button
            type="button"
            size="sm"
            autoFocus={!rejecting}
            variant={rejecting ? "destructive" : "default"}
            disabled={pending}
            onClick={() => handle(decision)}
          >
            {rejecting ? "Conferma rifiuto" : "Conferma approvazione"}
          </Button>
        </div>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
    );
  }

  return (
    // Su schermi stretti i bottoni vanno a capo invece di uscire dal riquadro.
    <div className="flex min-w-0 flex-wrap justify-end gap-2">
      <Button type="button" size="sm" variant="success" onClick={() => choose("approved")}>
        <Check />
        Approva
      </Button>
      <Button type="button" size="sm" variant="destructive-soft" onClick={() => choose("rejected")}>
        <X />
        Rifiuta
      </Button>
    </div>
  );
}
