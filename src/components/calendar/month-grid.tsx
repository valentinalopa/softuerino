import { cn } from "@/lib/utils";

// Pezzi comuni delle griglie a mese (eventi, le mie presenze, presenze del
// team): stessa intestazione, stesse celle, stesso numero del giorno.

const WEEKDAY_LABELS = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"];

export function MonthGridHeader() {
  return (
    <div className="grid grid-cols-month border-b border-border-subtle text-2xs font-semibold tracking-label text-muted-foreground uppercase">
      {WEEKDAY_LABELS.map((d) => (
        <div key={d} className="truncate px-1 py-2.5 md:px-2.5">
          {/* Sul telefono la colonna del weekend è troppo stretta per tre lettere. */}
          <span className="md:hidden">{d.slice(0, 2)}</span>
          <span className="hidden md:inline">{d}</span>
        </div>
      ))}
    </div>
  );
}

export function isWeekend(day: Date) {
  return day.getDay() === 0 || day.getDay() === 6;
}

// Cella di un giorno: bordi tenui, niente bordo sull'ultima riga e
// sull'ultima colonna; il weekend (colonna più stretta) appena velato.
export function monthCellClass(day: Date, minHeight: string) {
  return cn(
    "flex min-w-0 flex-col gap-1 overflow-hidden border-b border-r border-border-subtle p-1 md:p-1.5 [&:nth-child(7n)]:border-r-0 [&:nth-last-child(-n+7)]:border-b-0",
    minHeight,
    isWeekend(day) && "bg-subtle/60"
  );
}

// Numero del giorno: oggi nel cerchio accent, feriali del mese in evidenza,
// weekend e giorni degli altri mesi attenuati.
export function MonthDayNumber({ day, inMonth, isToday }: { day: Date; inMonth: boolean; isToday: boolean }) {
  return (
    <span
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium tabular-nums",
        isToday
          ? "bg-primary text-primary-foreground"
          : inMonth && !isWeekend(day)
            ? "text-foreground"
            : "text-muted-foreground/60"
      )}
    >
      {day.getDate()}
    </span>
  );
}
