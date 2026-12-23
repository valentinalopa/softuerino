import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { TONE_TEXT } from "@/lib/tones";
import { cn } from "@/lib/utils";

// Colonne della striscia secondo quante voci ha e lo spazio che ha davvero
// (container query: con la sidebar aperta lo schermo largo non basta). Su due
// colonne solo con un numero pari di voci, così non resta una casella vuota;
// ogni voce resta larga almeno ~220px.
const COLUMNS: Record<number, string> = {
  1: "",
  2: "@md:grid-cols-2",
  3: "@2xl:grid-cols-3",
  4: "@md:grid-cols-2 @4xl:grid-cols-4",
  5: "@2xl:grid-cols-3 @5xl:grid-cols-5",
};

// Saldi in un unico riquadro, separati da linee sottili (il fondo del
// contenitore che si vede nei gap di 1px) al posto di una card per voce.
export function BalanceStrip({
  count,
  columns,
  children,
}: {
  count: number;
  // Colonne su misura al posto di quelle decise da count (es. il Report su
  // mobile tiene due numeri per riga).
  columns?: string;
  children: React.ReactNode;
}) {
  return (
    // Una voce sola non si allunga su tutta la pagina.
    <div className={cn("surface @container overflow-hidden", count === 1 && "max-w-sm")}>
      <div className={cn("grid grid-cols-1 gap-px bg-border-subtle", columns ?? COLUMNS[count] ?? "@4xl:grid-cols-4")}>
        {children}
      </div>
    </div>
  );
}

// Una voce: etichetta, numero grande con l'unità accanto, dettaglio sotto.
// Con href tutta la voce porta alla pagina del dettaglio.
export function BalanceStat({
  label,
  value,
  unit,
  sub,
  href,
  negative = false,
  danger = false,
}: {
  label: React.ReactNode;
  value: string;
  unit?: string;
  // Più righe: una per informazione.
  sub?: string | string[];
  href?: string;
  // Saldo sotto zero: numero rosso e badge "In negativo".
  negative?: boolean;
  // Numero rosso senza badge (es. giorni di ore da registrare).
  danger?: boolean;
}) {
  const body = (
    <>
      <p className="flex min-h-6 items-center justify-between gap-2 text-sm text-muted-foreground">
        {label}
        {negative && <Badge variant="danger">In negativo</Badge>}
      </p>
      <p className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
        <span
          className={cn(
            "font-heading text-2xl leading-none font-semibold tracking-tight text-foreground tabular-nums",
            (negative || danger) && TONE_TEXT.danger
          )}
        >
          {value}
        </span>
        {unit && <span className="text-xs font-medium text-muted-foreground">{unit}</span>}
      </p>
      {sub && (
        <div className="mt-1.5 text-xs leading-5 text-muted-foreground">
          {(Array.isArray(sub) ? sub : [sub]).map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
    </>
  );
  const className = "block bg-card px-4 py-3.5";
  return href ? (
    <Link href={href} className={cn(className, "transition-colors duration-ds hover:bg-subtle")}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}
