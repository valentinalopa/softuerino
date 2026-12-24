import { useSyncExternalStore } from "react";

const MINUTE = 60_000;

function subscribe(onChange: () => void) {
  const timer = setInterval(onChange, 10_000);
  return () => clearInterval(timer);
}

// Ora corrente, aggiornata al cambio di minuto. Null sul server: l'ora esatta
// la conosce solo il browser.
export function useNow(): Date | null {
  const minute = useSyncExternalStore(
    subscribe,
    () => Math.floor(Date.now() / MINUTE),
    () => null
  );
  return minute === null ? null : new Date(minute * MINUTE);
}
