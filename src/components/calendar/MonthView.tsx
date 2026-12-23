"use client";

import { cn } from "@/lib/utils";
import { eventTouchesDay, isSameDay, monthGridDays } from "@/lib/calendar-utils";
import { MonthDayNumber, MonthGridHeader, monthCellClass } from "./month-grid";
import { isWorkingDay } from "@/lib/leave-days";
import { eventTypeStyle } from "./types";
import type { CalendarEventData } from "./types";
import type { CalendarAbsence } from "./DayAbsences";

export function MonthView({
  current,
  events,
  absences,
  onSelectDay,
  onSelectEvent,
}: {
  current: Date;
  events: CalendarEventData[];
  // Assenze del team: in ogni giorno lavorativo solo quante sono (il
  // dettaglio è nella vista giorno), o "Chiusura" se l'azienda è chiusa.
  absences: CalendarAbsence[];
  onSelectDay: (date: Date) => void;
  onSelectEvent: (event: CalendarEventData) => void;
}) {
  const days = monthGridDays(current);
  const today = new Date();
  const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  function absencesOn(day: Date) {
    const t = dayStart(day);
    return absences.filter((a) => dayStart(a.startDate) <= t && t <= dayStart(a.endDate));
  }

  return (
    <div className="overflow-hidden surface">
      <MonthGridHeader />
      <div className="grid grid-cols-month">
        {days.map((day) => {
          const inMonth = day.getMonth() === current.getMonth();
          const isToday = isSameDay(day, today);
          const dayEvents = events
            .filter((e) => eventTouchesDay(e, day))
            .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
          const visible = dayEvents.slice(0, 3);
          const overflow = dayEvents.length - visible.length;
          const dayAbsences = inMonth && isWorkingDay(day) ? absencesOn(day) : [];
          const closure = dayAbsences.some((a) => a.type === "chiusura");
          const absentCount = new Set(dayAbsences.map((a) => a.userId)).size;

          return (
            <div
              key={day.toISOString()}
              role="button"
              tabIndex={0}
              onClick={() => onSelectDay(day)}
              onKeyDown={(e) => {
                // Solo la cella stessa: i keydown dei chip evento interni
                // risalgono fin qui e non devono aprire la vista giorno.
                if (e.target !== e.currentTarget) return;
                if (e.key === "Enter" || e.key === " ") onSelectDay(day);
              }}
              className={cn(
                monthCellClass(day, "min-h-[104px]"),
                "cursor-pointer text-left transition-colors duration-ds hover:bg-subtle",
                closure && "bg-muted dark:bg-neutral-soft/40",
              )}
            >
              <MonthDayNumber day={day} inMonth={inMonth} isToday={isToday} />
              <div className="flex flex-col gap-0.5">
                {visible.map((event) => {
                  const style = eventTypeStyle(event.type);
                  return (
                    <span
                      key={event.id}
                      title={event.title}
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectEvent(event);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          e.stopPropagation();
                          onSelectEvent(event);
                        }
                      }}
                      className={cn(
                        "truncate rounded-sm border px-1.5 py-0.5 text-2xs",
                        style.chip
                      )}
                    >
                      {event.title}
                    </span>
                  );
                })}
                {overflow > 0 && (
                  <span className="px-1.5 text-2xs text-muted-foreground">
                    +{overflow} altri
                  </span>
                )}
              </div>
              {(closure || absentCount > 0) && (
                <span className="mt-auto flex items-center gap-1.5 px-1 text-2xs text-muted-foreground">
                  <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden />
                  <span className="truncate">
                    {closure ? "Chiusura" : `${absentCount} assent${absentCount === 1 ? "e" : "i"}`}
                  </span>
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
