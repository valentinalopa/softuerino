"use client";

import { useState } from "react";
import { Mail, Phone, Plus, X } from "lucide-react";
import { CLIENT_CONTACT_KIND_LABELS, type ClientContactKind } from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type ClientContact = { kind: ClientContactKind; value: string; label: string };

type Row = ClientContact & { key: number };

const ICONS = { email: Mail, phone: Phone } as const;

// Contatti del cliente (solo admin), nei form di nuovo cliente e di modifica.
// Di partenza una email e un telefono; se ne aggiungono quanti servono. Le
// righe lasciate vuote non vengono salvate.
export function ClientContactsFields({
  idPrefix,
  defaultContacts = [],
}: {
  idPrefix: string;
  defaultContacts?: ClientContact[];
}) {
  const [rows, setRows] = useState<Row[]>(() => {
    const initial: ClientContact[] = [...defaultContacts];
    if (!initial.some((c) => c.kind === "email")) initial.push({ kind: "email", value: "", label: "" });
    if (!initial.some((c) => c.kind === "phone")) initial.push({ kind: "phone", value: "", label: "" });
    return initial.map((c, key) => ({ ...c, key }));
  });
  const [nextKey, setNextKey] = useState(rows.length);

  function add(kind: ClientContactKind) {
    setRows((current) => [...current, { kind, value: "", label: "", key: nextKey }]);
    setNextKey((k) => k + 1);
  }

  function update(key: number, patch: Partial<ClientContact>) {
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  function remove(key: number) {
    setRows((current) => current.filter((r) => r.key !== key));
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Label>Contatti</Label>
      <p className="text-xs text-muted-foreground">Visibili solo agli admin.</p>
      <div className="flex flex-col gap-2">
        {rows.map((row) => {
          const Icon = ICONS[row.kind];
          const kindLabel = CLIENT_CONTACT_KIND_LABELS[row.kind];
          return (
            <div key={row.key} className="flex items-start gap-2">
              <input type="hidden" name="contactKind" value={row.kind} />
              <Icon className="mt-2.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[3fr_2fr]">
                <Input
                  id={`${idPrefix}-contact-${row.key}`}
                  name="contactValue"
                  type={row.kind === "email" ? "email" : "tel"}
                  inputMode={row.kind === "email" ? "email" : "tel"}
                  placeholder={row.kind === "email" ? "nome@azienda.it" : "+39 333 1234567"}
                  aria-label={kindLabel}
                  value={row.value}
                  onChange={(e) => update(row.key, { value: e.target.value })}
                />
                <Input
                  name="contactLabel"
                  placeholder="Riferimento"
                  aria-label={`Riferimento ${kindLabel.toLowerCase()}`}
                  value={row.label}
                  onChange={(e) => update(row.key, { label: e.target.value })}
                />
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="mt-0.5"
                aria-label={`Rimuovi ${kindLabel.toLowerCase()}`}
                onClick={() => remove(row.key)}
              >
                <X className="size-4" />
              </Button>
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => add("email")}>
          <Plus className="size-4" />
          Email
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => add("phone")}>
          <Plus className="size-4" />
          Telefono
        </Button>
      </div>
    </div>
  );
}

// Elenco compatto per la tabella clienti: link cliccabili (mailto/tel).
export function ClientContactsList({ contacts }: { contacts: ClientContact[] }) {
  if (contacts.length === 0) return <span className="text-sm text-muted-foreground/60">—</span>;
  return (
    <ul className="space-y-0.5 text-sm">
      {contacts.map((c, i) => {
        const Icon = ICONS[c.kind];
        const href = c.kind === "email" ? `mailto:${c.value}` : `tel:${c.value.replace(/[^\d+]/g, "")}`;
        return (
          <li key={i} className="flex min-w-0 items-center gap-1.5">
            <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <a href={href} title={c.value} className="truncate hover:underline">
              {c.value}
            </a>
            {c.label && <span className="truncate text-xs text-muted-foreground">· {c.label}</span>}
          </li>
        );
      })}
    </ul>
  );
}
