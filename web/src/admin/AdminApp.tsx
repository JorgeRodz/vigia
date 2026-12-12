import { useCallback, useEffect, useState } from 'react';
import { Footer, Header } from '../components/Layout';
import { configureAuth, currentUserEmail, logout } from './auth';
import { SessionContext } from './context';
import { DemoControl } from './DemoControl';
import { IncidentsAdmin } from './IncidentsAdmin';
import { Login } from './Login';
import { MonitorsAdmin } from './MonitorsAdmin';

type State = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'signedOut'; notice?: string } | { kind: 'signedIn'; email: string };

export default function AdminApp() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  const refreshUser = useCallback(async () => {
    try {
      await configureAuth();
      const email = await currentUserEmail();
      setState(email ? { kind: 'signedIn', email } : { kind: 'signedOut' });
    } catch (err) {
      setState({ kind: 'error', message: (err as Error).message });
    }
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const signOutNow = useCallback(async (notice?: string) => {
    await logout().catch(() => undefined);
    setState({ kind: 'signedOut', notice });
  }, []);

  const onSessionExpired = useCallback(() => void signOutNow('Tu sesión expiró. Vuelve a iniciar sesión.'), [signOutNow]);

  const actions =
    state.kind === 'signedIn' ? (
      <div className="header-actions">
        <span className="muted small">{state.email}</span>
        <button type="button" className="btn btn-small" onClick={() => void signOutNow()}>
          Cerrar sesión
        </button>
      </div>
    ) : undefined;

  return (
    <SessionContext.Provider value={{ onSessionExpired }}>
      <Header admin actions={actions} />
      <main className="page admin">
        {state.kind === 'loading' && <p className="muted">Cargando…</p>}
        {state.kind === 'error' && <p className="alert" role="alert">{state.message}</p>}
        {state.kind === 'signedOut' && (
          <>
            {state.notice && <p className="alert alert-info" role="status">{state.notice}</p>}
            <Login onSignedIn={() => void refreshUser()} />
          </>
        )}
        {state.kind === 'signedIn' && (
          <div className="admin-sections">
            <DemoControl />
            <MonitorsAdmin />
            <IncidentsAdmin />
          </div>
        )}
      </main>
      <Footer />
    </SessionContext.Provider>
  );
}
