"use client";

import { useId, useRef, useState } from "react";
import { Textarea } from "@/components/ui/textarea";
import type { MentionPerson } from "@/lib/mentions";
import { cn, normalizeSearch } from "@/lib/utils";

const MAX_OPTIONS = 6;

// Tag che si sta scrivendo: la "@" più vicina prima del cursore, a inizio
// parola, seguita al massimo da nome e cognome.
function queryAt(text: string, caret: number) {
  const match = /(?:^|[^\p{L}\p{N}_])@([^\s@]*(?: [^\s@]*)?)$/u.exec(text.slice(0, caret));
  return match ? { start: caret - match[1].length - 1, text: match[1] } : null;
}

// Area di testo in cui "@" propone le persone da taggare. Il campo non è
// controllato (come gli altri dei form): il tag resta testo, "@Nome Cognome".
export function MentionTextarea({
  people,
  hint,
  id,
  ...props
}: Omit<React.ComponentProps<typeof Textarea>, "ref" | "value" | "onChange"> & {
  people: MentionPerson[];
  // Spiegazione sotto il campo (chi viene avvisato e cosa riceve).
  hint?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const uid = useId();
  const listId = `${uid}-list`;
  const hintId = `${uid}-hint`;
  const [query, setQuery] = useState<{ start: number; text: string } | null>(null);
  const [active, setActive] = useState(0);

  const search = query ? normalizeSearch(query.text) : "";
  const options = query
    ? people
        .filter((p) => {
          const name = normalizeSearch(p.name);
          return name.startsWith(search) || name.split(" ").some((word) => word.startsWith(search));
        })
        .slice(0, MAX_OPTIONS)
    : [];
  const open = options.length > 0;
  const current = Math.min(active, options.length - 1);

  function refresh() {
    const el = ref.current;
    if (!el) return;
    const next = el.selectionStart === el.selectionEnd ? queryAt(el.value, el.selectionStart) : null;
    // Nome già completo seguito da uno spazio: il tag è chiuso.
    const done = next && people.some((p) => `${p.name} `.toLowerCase() === next.text.toLowerCase());
    setQuery(done ? null : next);
    setActive(0);
  }

  function pick(person: MentionPerson) {
    const el = ref.current;
    if (!el || !query) return;
    const caret = el.selectionStart;
    const space = /^\s/.test(el.value.slice(caret)) ? "" : " ";
    el.setRangeText(`@${person.name}${space}`, query.start, caret, "end");
    el.focus();
    setQuery(null);
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="relative">
        <Textarea
          {...props}
          ref={ref}
          id={id}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open ? `${listId}-${current}` : undefined}
          aria-describedby={hint ? hintId : undefined}
          onInput={refresh}
          onClick={refresh}
          onBlur={() => setQuery(null)}
          onKeyDown={(event) => {
            if (!open || event.nativeEvent.isComposing) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setActive((current + (event.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
            } else if (event.key === "Enter" || event.key === "Tab") {
              event.preventDefault();
              pick(options[current]);
            } else if (event.key === "Escape") {
              // Chiude solo l'elenco, non il pannello che contiene il form.
              event.preventDefault();
              event.stopPropagation();
              event.nativeEvent.stopImmediatePropagation();
              setQuery(null);
            }
          }}
        />
        {open && (
          <ul
            id={listId}
            role="listbox"
            aria-label="Persone da taggare"
            // Sopra il campo: di solito è l'ultimo del pannello, sotto uscirebbe dalla vista.
            className="absolute inset-x-0 bottom-full z-20 mb-1 overflow-hidden rounded-lg border border-surface-border bg-popover p-1 text-sm text-popover-foreground shadow-md"
          >
            {options.map((person, i) => (
              <li
                key={person.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === current}
                // mousedown: prima che il campo perda il focus.
                onMouseDown={(event) => {
                  event.preventDefault();
                  pick(person);
                }}
                onMouseEnter={() => setActive(i)}
                className={cn(
                  "cursor-pointer rounded-md px-2.5 py-1.5",
                  i === current && "bg-primary-soft text-primary-soft-foreground"
                )}
              >
                {person.name}
              </li>
            ))}
          </ul>
        )}
      </div>
      {hint && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}
