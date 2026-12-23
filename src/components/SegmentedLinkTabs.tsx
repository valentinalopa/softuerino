import Link from "next/link";
import { cn } from "@/lib/utils";

// DS Tabs: guscio Neutral 100, tab attiva bianca con ombra xs. Raggi e
// altezza delle Tabs di shadcn (guscio 36px arrotondato lg, schede md).
// Con link (navigazione) o con pulsanti (stato locale, es. vista del
// calendario). Sotto altre tab si usa level="secondary": sottolineate, così si
// capisce quale fila comanda.
const TRACK = "flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-lg border border-surface-border bg-muted p-[3px]";

function itemClass(active: boolean) {
  return cn(
    // Su mobile più compatte: ci stanno anche 4-5 schede senza scorrere.
    "rounded-md px-2 py-1.5 text-xs leading-4 whitespace-nowrap transition-colors duration-ds ease-ds sm:px-3 sm:text-sm sm:leading-5",
    active
      ? "bg-card font-semibold text-primary-soft-foreground shadow-xs"
      : "font-medium text-muted-foreground hover:text-foreground"
  );
}

const SECONDARY_TRACK = "flex max-w-full gap-5 overflow-x-auto border-b";

function secondaryItemClass(active: boolean) {
  return cn(
    // Focus dentro la scheda: il contenitore scorre e taglierebbe l'alone.
    "border-b-2 pt-1 pb-2 text-sm leading-5 font-medium whitespace-nowrap transition-colors duration-ds ease-ds outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
    active
      ? "border-primary text-foreground"
      : "border-transparent text-muted-foreground hover:border-input hover:text-foreground"
  );
}

export function SegmentedLinkTabs({
  items,
  level = "primary",
}: {
  items: { key: string; label: string; href: string; active: boolean }[];
  // "secondary": tab dentro una pagina che ha già le sue.
  level?: "primary" | "secondary";
}) {
  const secondary = level === "secondary";
  return (
    <div className={secondary ? SECONDARY_TRACK : TRACK}>
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          aria-current={item.active ? "page" : undefined}
          className={secondary ? secondaryItemClass(item.active) : itemClass(item.active)}
        >
          {item.label}
        </Link>
      ))}
    </div>
  );
}

export function SegmentedButtonTabs<K extends string>({
  items,
  value,
  onChange,
}: {
  items: { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
}) {
  return (
    <div className={TRACK} role="group">
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          aria-pressed={item.key === value}
          onClick={() => onChange(item.key)}
          className={itemClass(item.key === value)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
