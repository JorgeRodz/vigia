import { lazy, Suspense } from 'react';
import { StatusPage } from './StatusPage';

// El panel se descarga aparte: la página pública no carga el código de inicio de sesión.
const AdminApp = lazy(() => import('./admin/AdminApp'));

export function App() {
  if (window.location.pathname.startsWith('/admin')) {
    return (
      <Suspense fallback={<p className="page muted">Cargando panel…</p>}>
        <AdminApp />
      </Suspense>
    );
  }
  return <StatusPage />;
}
