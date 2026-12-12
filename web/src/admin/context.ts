import { createContext, useCallback, useContext, useState } from 'react';
import { SessionExpiredError } from './auth';

/** Permite a cualquier sección del panel avisar que la sesión expiró. */
export const SessionContext = createContext<{ onSessionExpired: () => void }>({ onSessionExpired: () => {} });

/** Ejecuta una acción del panel con estado de "ocupado", error legible y manejo de sesión expirada. */
export function useAction() {
  const { onSessionExpired } = useContext(SessionContext);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
      setBusy(true);
      setError(null);
      try {
        return await fn();
      } catch (err) {
        if (err instanceof SessionExpiredError) onSessionExpired();
        else setError((err as Error).message);
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [onSessionExpired],
  );

  return { busy, error, setError, run };
}
