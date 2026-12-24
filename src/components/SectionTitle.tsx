import Link from "next/link";
import { ChevronRight } from "lucide-react";

// Titolo di sezione con una riga sottile sotto e, a destra, un link alla
// pagina completa o un'azione. Sostituisce l'intestazione delle card dove
// basta separare le parti della pagina.
export function SectionTitle({
  id,
  action,
  trailing,
  children,
}: {
  id?: string;
  action?: { href: string; label: string };
  // In alternativa al link: un controllo qualsiasi (es. un bottone "Aggiungi").
  trailing?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`flex justify-between gap-4 border-b border-border-subtle pb-2 ${trailing ? "items-center" : "items-baseline"}`}
    >
      <h2 id={id} className="text-base leading-6">
        {children}
      </h2>
      {action && (
        <Link
          href={action.href}
          className="-my-1.5 flex shrink-0 items-center gap-0.5 py-1.5 text-sm text-muted-foreground transition-colors duration-ds hover:text-foreground"
        >
          {action.label}
          <ChevronRight className="size-3.5" aria-hidden />
        </Link>
      )}
      {trailing}
    </div>
  );
}

// Stato vuoto di una sezione: una riga dentro lo stesso riquadro che avrebbe il
// contenuto, così il testo non resta sospeso sullo sfondo della pagina.
export function EmptyLine({ children }: { children: React.ReactNode }) {
  return <p className="surface px-4 py-3 text-sm text-muted-foreground">{children}</p>;
}
