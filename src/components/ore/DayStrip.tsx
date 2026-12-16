import Link from "next/link";
import { TONE_DOT } from "@/lib/tones";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { appendQuery, cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { shortDayLabel } from "@/lib/calendar-utils";
import { dateKey } from "@/lib/attendance-utils";
import { isWorkingDay } from "@/lib/leave-days";
import { DayStripScroller } from "@/components/ore/DayStripScroller";

export function DayStrip({
  days,
  selectedKey,
  windowKey,
  loggedKeys,
  absentKeys,
  prevHref,
  nextHref,
  basePath = "/ore",
}: {
  days: Date[];
  selectedKey: string;
  windowKey: string;
  loggedKeys: Set<string>;
  // Giorni di assenza approvata a giornata intera: non vanno registrati.
  absentKeys: Set<string>;
  prevHref: string;
  nextHref: string;
  // Pagina che ospita la strip (es. "/ore" o "/team/abc?tab=ore").
  basePath?: string;
}) {
  const today = new Date();
  const todayKey = dateKey(today);

  return (
    // Un solo riquadro con i giorni dentro, al posto di una card per giorno:
    // il selezionato si riconosce dal fondo accent, oggi da un'etichetta.
    <div className="surface flex items-center gap-1 p-1.5">
      <Link
        href={prevHref}
        aria-label="Giorni precedenti"
        className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "shrink-0")}
      >
        <ChevronLeft className="size-4" />
      </Link>
      <DayStripScroller selectedKey={selectedKey}>
        {days.map((day) => {
          const key = dateKey(day);
          const selected = key === selectedKey;
          const logged = loggedKeys.has(key);
          // Weekend, feste comandate e assenze: grigi come i giorni futuri.
          const rest = !isWorkingDay(day) || absentKeys.has(key);
          const future = key > todayKey;

          const dotClass = logged
            ? TONE_DOT.success
            : rest || future
              ? "bg-muted-foreground/30"
              : TONE_DOT.danger;

          return (
            <Link
              key={key}
              href={appendQuery(basePath, { date: key, window: windowKey })}
              aria-current={selected ? "date" : undefined}
              className={cn(
                "flex min-w-14 flex-1 flex-col items-center gap-1 rounded-lg px-2 py-2 text-center transition-colors duration-ds",
                selected ? "bg-primary-soft text-primary-soft-foreground" : "hover:bg-muted",
                (rest || future) && !selected && "text-muted-foreground"
              )}
            >
              <span className={cn("text-2xs", selected ? "font-semibold" : "text-muted-foreground")}>
                {key === todayKey ? "Oggi" : shortDayLabel(day)}
              </span>
              <span className={cn("text-lg leading-6 font-semibold tabular-nums", !(rest || future) && !selected && "text-foreground")}>
                {day.getDate()}
              </span>
              <span className={cn("size-1.5 rounded-full", dotClass)} />
            </Link>
          );
        })}
      </DayStripScroller>
      <Link
        href={nextHref}
        aria-label="Giorni successivi"
        className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "shrink-0")}
      >
        <ChevronRight className="size-4" />
      </Link>
    </div>
  );
}
