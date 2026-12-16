"use client";

import { useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowDownIcon, ArrowUpIcon, ChevronsUpDownIcon, NotebookTextIcon, SearchIcon, XIcon } from "lucide-react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { TASK_PRIORITY_LABELS, type TaskPriority } from "@/lib/constants";
import { formatDate } from "@/lib/leave-format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TONE_TEXT, type Tone } from "@/lib/tones";
import { TaskStatusSelect } from "@/components/task/TaskStatusSelect";
import { ConfirmDeleteButton } from "@/components/ConfirmDeleteButton";
import { deleteTask } from "@/lib/actions";
import { EditTaskSheet } from "@/components/task/EditTaskSheet";
import { cn, normalizeSearch } from "@/lib/utils";
import { MobileList, MobileListItem } from "@/components/MobileList";
import { Card, CardContent } from "@/components/ui/card";
import {
  DEFAULT_SORT_DIR,
  parseTaskSort,
  sortTasks,
  type TaskSort,
  type TaskSortKey,
} from "@/lib/task-sort";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";


type TaskRow = {
  id: string;
  title: string;
  notes: string;
  status: string;
  priority: string | null;
  dueDate: Date | null;
  client: { id: string; name: string } | null;
  assignees: { user: { id: string; name: string } }[];
};

const PRIORITY_TONES: Record<TaskPriority, Tone> = {
  low: "neutral",
  medium: "warning",
  high: "danger",
};

// Titolo con il segno delle note: le note si leggono aprendo il task.
function TaskTitle({ task }: { task: TaskRow }) {
  return (
    <>
      {task.title}
      {task.notes && (
        <NotebookTextIcon
          className="ml-1.5 inline size-4 align-[-2px] text-muted-foreground"
          role="img"
          aria-label="Con note"
        >
          <title>Con note</title>
        </NotebookTextIcon>
      )}
    </>
  );
}

// Bassa resta testo: il colore va solo a ciò che chiede attenzione.
export function PriorityBadge({ priority }: { priority: TaskPriority }) {
  if (priority === "low") {
    return <span className="text-xs text-muted-foreground">{TASK_PRIORITY_LABELS.low}</span>;
  }
  return <Badge variant={PRIORITY_TONES[priority]}>{TASK_PRIORITY_LABELS[priority]}</Badge>;
}

// Scadenza letta rispetto a oggi: scaduta in rosso, entro tre giorni in
// giallo, oggi e domani a parole. I task completati non scadono.
function DueDate({ date, done }: { date: Date; done: boolean }) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  const days = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  const label = days === 0 ? "Oggi" : days === 1 ? "Domani" : formatDate(date);
  if (done) return <span className="text-muted-foreground">{formatDate(date)}</span>;
  return (
    <span
      className={cn(
        "whitespace-nowrap",
        days < 0 ? `font-medium ${TONE_TEXT.danger}` : days <= 3 ? `font-medium ${TONE_TEXT.warning}` : "text-muted-foreground"
      )}
      title={formatDate(date)}
    >
      {days < 0 ? `Scaduto il ${formatDate(date)}` : label}
    </span>
  );
}

// Intestazione cliccabile: primo clic nel verso proposto, poi alterna.
function SortableHead({
  sortKey,
  sort,
  onSort,
  children,
}: {
  sortKey: TaskSortKey;
  sort: TaskSort;
  onSort: (key: TaskSortKey) => void;
  children: ReactNode;
}) {
  const active = sort?.key === sortKey;
  const Icon = !active ? ChevronsUpDownIcon : sort.dir === "asc" ? ArrowUpIcon : ArrowDownIcon;
  return (
    <TableHead aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      {/* Pattern "data table" di shadcn: Button ghost nell'intestazione. */}
      <Button
        variant="ghost"
        size="xs"
        onClick={() => onSort(sortKey)}
        className={cn("-ml-2.5 font-semibold tracking-label uppercase", !active && "text-muted-foreground")}
      >
        {children}
        <Icon className={cn(!active && "opacity-50")} aria-hidden />
      </Button>
    </TableHead>
  );
}

export function TasksTable({
  tasks,
  users,
  clients,
  emptyMessage = "Nessun task ancora.",
  toolbar,
  notice,
}: {
  tasks: TaskRow[];
  // Opzioni del pannello di modifica (stesse di "Nuovo task").
  users: { id: string; name: string }[];
  clients: { id: string; name: string }[];
  emptyMessage?: string;
  // Viste e filtri della pagina: stanno sulla stessa riga della ricerca.
  toolbar?: ReactNode;
  // Testo sotto la riga dei filtri (es. la nota dell'archivio).
  notice?: ReactNode;
}) {
  // Si tiene l'id, non il task: dopo un salvataggio la tabella si aggiorna.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = tasks.find((task) => task.id === selectedId) ?? null;

  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const sort = parseTaskSort(searchParams.get("sort"), searchParams.get("dir"));
  // Ricerca nel titolo, nelle note e nel cliente: sta nel browser, la lista è
  // già tutta qui.
  const [query, setQuery] = useState("");
  const normalizedQuery = normalizeSearch(query);
  const sortedTasks = sortTasks(tasks, sort).filter(
    (task) =>
      !normalizedQuery ||
      [task.title, task.notes, task.client?.name ?? ""].some((text) => normalizeSearch(text).includes(normalizedQuery))
  );

  function handleSort(key: TaskSortKey) {
    const params = new URLSearchParams(searchParams.toString());
    const dir = sort?.key === key ? (sort.dir === "asc" ? "desc" : "asc") : DEFAULT_SORT_DIR[key];
    params.set("sort", key);
    params.set("dir", dir);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
      {toolbar}
      {tasks.length > 0 && (
        <InputGroup className="h-10 w-full sm:w-auto sm:min-w-64 sm:flex-1">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="text"
            role="searchbox"
            aria-label="Cerca task"
            placeholder="Cerca task…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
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
      </div>
      {notice}
      {/* La ricerca sta fuori dalla card: dentro, la card toglie i margini
          laterali quando contiene la tabella e il campo finiva sul bordo. */}
      <Card>
        <CardContent>
      {/* Sette colonne non stanno su tablet né su laptop con la sidebar aperta: schede fino a xl. */}
      <MobileList className="md:block xl:hidden">
        {sortedTasks.map((task) => (
          <MobileListItem key={task.id} onOpen={() => setSelectedId(task.id)} label={`Modifica ${task.title}`}>
            <div className="flex items-start justify-between gap-2">
              <p className="min-w-0 pt-1.5 font-medium break-words text-foreground">
                <TaskTitle task={task} />
              </p>
              <ConfirmDeleteButton
                successMessage="Task eliminato"
                label={`Elimina ${task.title}`}
                title={`Eliminare "${task.title}"?`}
                description="Il task viene eliminato per tutti. L'operazione non è reversibile."
                onConfirm={() => deleteTask(task.id)}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {task.client && <span className="font-medium text-foreground">{task.client.name}</span>}
              {task.priority && <PriorityBadge priority={task.priority as TaskPriority} />}
              {task.dueDate && <DueDate date={task.dueDate} done={task.status === "done"} />}
            </div>
            {task.assignees.length > 0 && (
              <p className="text-xs text-muted-foreground">{task.assignees.map((a) => a.user.name).join(", ")}</p>
            )}
            <TaskStatusSelect taskId={task.id} status={task.status} />
          </MobileListItem>
        ))}
        {sortedTasks.length === 0 && (
          <MobileListItem className="text-center text-muted-foreground">
            {tasks.length > 0 ? `Nessun task corrisponde a “${query.trim()}”.` : emptyMessage}
          </MobileListItem>
        )}
      </MobileList>
      <Table containerClassName="hidden xl:block">
        <TableHeader>
          <TableRow>
            <SortableHead sortKey="title" sort={sort} onSort={handleSort}>Task</SortableHead>
            <SortableHead sortKey="client" sort={sort} onSort={handleSort}>Cliente</SortableHead>
            <SortableHead sortKey="assignees" sort={sort} onSort={handleSort}>Assegnatari</SortableHead>
            <SortableHead sortKey="status" sort={sort} onSort={handleSort}>Stato</SortableHead>
            <SortableHead sortKey="priority" sort={sort} onSort={handleSort}>Priorità</SortableHead>
            <SortableHead sortKey="dueDate" sort={sort} onSort={handleSort}>Scadenza</SortableHead>
            <TableHead>
              <span className="sr-only">Azioni</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sortedTasks.map((task) => (
            <TableRow
              key={task.id}
              tabIndex={0}
              aria-label={`Modifica ${task.title}`}
              className="cursor-pointer focus-visible:bg-subtle focus-visible:outline-none"
              onClick={(event) => {
                // Stato e cestino hanno la loro azione: il clic lì non apre il pannello.
                if ((event.target as HTMLElement).closest("button, select, a, input")) return;
                setSelectedId(task.id);
              }}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setSelectedId(task.id);
                }
              }}
            >
              {/* Titolo e assegnatari vanno a capo: la tabella resta nella card
                  invece di scorrere in orizzontale nascondendo il titolo. */}
              <TableCell className="min-w-48 font-medium whitespace-normal break-words">
                <TaskTitle task={task} />
              </TableCell>
              {/* Testo semplice: i colori della riga restano a stato, priorità
                  e scadenza. */}
              <TableCell className="text-foreground">
                {task.client ? task.client.name : <span className="text-muted-foreground/60">—</span>}
              </TableCell>
              <TableCell className="min-w-40 whitespace-normal text-muted-foreground">
                {task.assignees.length > 0 ? (
                  task.assignees.map((a) => a.user.name).join(", ")
                ) : (
                  <span className="text-muted-foreground/60">—</span>
                )}
              </TableCell>
              <TableCell>
                <TaskStatusSelect taskId={task.id} status={task.status} />
              </TableCell>
              <TableCell>
                {task.priority && <PriorityBadge priority={task.priority as TaskPriority} />}
              </TableCell>
              <TableCell>
                {task.dueDate ? (
                  <DueDate date={task.dueDate} done={task.status === "done"} />
                ) : (
                  <span className="text-muted-foreground/60">—</span>
                )}
              </TableCell>
              <TableCell className="text-right">
                <ConfirmDeleteButton
                  successMessage="Task eliminato"
                  label={`Elimina ${task.title}`}
                  title={`Eliminare "${task.title}"?`}
                  description="Il task viene eliminato per tutti. L'operazione non è reversibile."
                  onConfirm={() => deleteTask(task.id)}
                />
              </TableCell>
            </TableRow>
          ))}
          {sortedTasks.length === 0 && (
            <TableRow>
              <TableCell colSpan={7} className="text-center text-muted-foreground">
                {tasks.length > 0 ? `Nessun task corrisponde a “${query.trim()}”.` : emptyMessage}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
        </CardContent>
      </Card>
      <EditTaskSheet
        task={
          selected && {
            id: selected.id,
            title: selected.title,
            notes: selected.notes,
            clientId: selected.client?.id ?? null,
            client: selected.client,
            status: selected.status,
            priority: selected.priority,
            dueDate: selected.dueDate,
            assigneeIds: selected.assignees.map((a) => a.user.id),
          }
        }
        users={users}
        clients={clients}
        onClose={() => setSelectedId(null)}
      />
    </div>
  );
}
