import "server-only";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { notifyEventInvite, notifyEventMentions } from "@/lib/email/notifications";

// Effetti di contorno dopo una scrittura di eventi fatta dall'app, gli stessi
// delle server action del web: le pagine si aggiornano e chi è stato aggiunto
// riceve l'invito (solo i nuovi partecipanti, mai chi c'era già). Chi è taggato
// nella descrizione (@Nome Cognome) riceve un avviso, se non ha già l'invito.
export function afterEventWrite(
  event: { id: string; description: string | null },
  newParticipantIds: string[],
  actorId: string,
  previousDescription: string | null = null
) {
  revalidatePath("/");
  revalidatePath("/calendario");
  if (newParticipantIds.length > 0) {
    after(() => notifyEventInvite(event.id, newParticipantIds, actorId));
  }
  if (event.description?.includes("@")) {
    after(() => notifyEventMentions(event.id, actorId, { previousDescription, alreadyInvited: newParticipantIds }));
  }
}

export function afterEventDelete() {
  revalidatePath("/");
  revalidatePath("/calendario");
}
