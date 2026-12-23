"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DiscardChangesDialog } from "@/components/form/unsaved-changes";

// Avviso se si lascia la pagina con modifiche non salvate: i link dell'app
// aprono una conferma, chiudere o ricaricare la scheda usa quella del browser.
// Non copre il tasto Indietro del browser, che in Next non si può fermare.
export function LeavePageGuard({ dirty, description }: { dirty: boolean; description: string }) {
  const router = useRouter();
  const [href, setHref] = useState<string | null>(null);

  useEffect(() => {
    if (!dirty) return;

    function onClick(event: MouseEvent) {
      // Nuova scheda, download o altro sito: la pagina resta aperta, o ci
      // pensa beforeunload.
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      const url = new URL(link.href);
      if (url.origin !== window.location.origin) return;
      // Su window in cattura: prima dei gestori di Link.
      event.preventDefault();
      event.stopPropagation();
      setHref(url.pathname + url.search + url.hash);
    }
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
    }

    window.addEventListener("click", onClick, true);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [dirty]);

  return (
    <DiscardChangesDialog
      open={href !== null}
      onOpenChange={(open) => {
        if (!open) setHref(null);
      }}
      onDiscard={() => {
        if (href) router.push(href);
      }}
      title="Uscire senza salvare?"
      description={description}
      discardText="Esci senza salvare"
    />
  );
}
