import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";

type Option = { id: string; name: string };

// Export "Ore di una persona su un cliente": form GET verso il CSV, così il
// download parte dal browser senza JavaScript. Le voci compaiono sotto il loro
// cliente; scegliendo il cliente principale le ore delle voci sono comprese.
export function PersonClientHoursExport({
  people,
  clients,
  defaultFrom,
  defaultTo,
}: {
  people: (Option & { active: boolean })[];
  clients: (Option & { isChild: boolean })[];
  defaultFrom: string;
  defaultTo: string;
}) {
  return (
    <form action="/api/ore-persona-cliente" method="get" className="space-y-3 py-3">
      <div className="flex items-center gap-3">
        <Download className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">Ore di una persona su un cliente (CSV)</span>
          <span className="block text-xs text-muted-foreground">Giorno per giorno, con descrizione e totale</span>
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="export-person">Persona</Label>
          <NativeSelect id="export-person" name="userId" required defaultValue="" containerClassName="w-full" className="w-full">
            <option value="" disabled>
              Scegli…
            </option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.active ? p.name : `${p.name} (non attivo)`}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="export-client">Cliente</Label>
          <NativeSelect id="export-client" name="clientId" required defaultValue="" containerClassName="w-full" className="w-full">
            <option value="" disabled>
              Scegli…
            </option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.isChild ? `  ↳ ${c.name}` : c.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="export-from">Dal</Label>
          <Input id="export-from" name="from" type="date" required defaultValue={defaultFrom} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="export-to">Al</Label>
          <Input id="export-to" name="to" type="date" required defaultValue={defaultTo} />
        </div>
      </div>
      <Button type="submit" variant="outline" size="sm">
        <Download />
        Scarica CSV
      </Button>
    </form>
  );
}
