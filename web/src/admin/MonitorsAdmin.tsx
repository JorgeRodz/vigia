import { useContext, useEffect, useState } from 'react';
import { StatusPill } from '../components/StatusIcon';
import { fmtMs, hostOf } from '../format';
import { STATUS_META } from '../status';
import { adminApi, type AdminMonitor, type MonitorInput } from './adminApi';
import { SessionExpiredError } from './auth';
import { SessionContext, useAction } from './context';
import { MonitorForm } from './MonitorForm';
import { usePolling } from '../hooks';

type Editing = { kind: 'new' } | { kind: 'edit'; monitor: AdminMonitor } | null;

export function MonitorsAdmin() {
  const [version, setVersion] = useState(0);
  const list = usePolling(() => adminApi.listMonitors(), 30_000, String(version));
  const [editing, setEditing] = useState<Editing>(null);
  const form = useAction();
  const rowAction = useAction();
  const reload = () => setVersion((v) => v + 1);
  const { onSessionExpired } = useContext(SessionContext);
  useEffect(() => {
    if (list.error instanceof SessionExpiredError) onSessionExpired();
  }, [list.error, onSessionExpired]);

  const monitors = [...(list.data?.monitors ?? [])].sort((a, b) => a.name.localeCompare(b.name));

  const save = (input: MonitorInput) => {
    void form.run(async () => {
      if (editing?.kind === 'edit') await adminApi.updateMonitor(editing.monitor.id, input);
      else await adminApi.createMonitor(input);
      setEditing(null);
      reload();
    });
  };

  const toggle = (m: AdminMonitor) => {
    void rowAction.run(async () => {
      await adminApi.updateMonitor(m.id, { enabled: !m.enabled });
      reload();
    });
  };

  const remove = (m: AdminMonitor) => {
    if (!window.confirm(`¿Eliminar el monitor "${m.name}"? Vigía dejará de revisarlo.`)) return;
    void rowAction.run(async () => {
      await adminApi.deleteMonitor(m.id);
      reload();
    });
  };

  return (
    <section className="card" aria-labelledby="monitors-title">
      <header className="section-head">
        <div>
          <h2 id="monitors-title">Monitores</h2>
          <p className="muted">Sitios que Vigía revisa cada minuto (máximo 20).</p>
        </div>
        {!editing && (
          <button type="button" className="btn btn-primary" onClick={() => { form.setError(null); setEditing({ kind: 'new' }); }}>
            Agregar monitor
          </button>
        )}
      </header>

      {editing && (
        <MonitorForm
          key={editing.kind === 'edit' ? editing.monitor.id : 'new'}
          initial={editing.kind === 'edit' ? editing.monitor : undefined}
          busy={form.busy}
          error={form.error}
          onSubmit={save}
          onCancel={() => setEditing(null)}
        />
      )}

      {rowAction.error && <p className="alert" role="alert">{rowAction.error}</p>}
      {list.error && !list.data && <p className="alert" role="alert">No se pudieron cargar los monitores: {list.error.message}</p>}

      <div className="table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">Monitor</th>
              <th scope="col">Estado</th>
              <th scope="col">Última latencia</th>
              <th scope="col">Umbral</th>
              <th scope="col">Revisión</th>
              <th scope="col"><span className="sr-only">Acciones</span></th>
            </tr>
          </thead>
          <tbody>
            {monitors.map((m) => (
              <tr key={m.id} className={m.enabled ? undefined : 'is-disabled'}>
                <td>
                  <strong>{m.name}</strong>
                  <div className="muted small url" title={m.url}>{hostOf(m.url)}</div>
                </td>
                <td>
                  <StatusPill tone={STATUS_META[m.status].tone} label={STATUS_META[m.status].label} />
                </td>
                <td className="num">{fmtMs(m.lastLatencyMs)}</td>
                <td className="num">{fmtMs(m.degradedThresholdMs)}</td>
                <td>
                  <label className="switch">
                    <input type="checkbox" checked={m.enabled} disabled={rowAction.busy} onChange={() => toggle(m)} aria-label={`Revisar ${m.name}`} />
                    <span>{m.enabled ? 'Activa' : 'Pausada'}</span>
                  </label>
                </td>
                <td className="row-actions">
                  <button type="button" className="btn btn-small" onClick={() => { form.setError(null); setEditing({ kind: 'edit', monitor: m }); }}>
                    Editar
                  </button>
                  <button type="button" className="btn btn-small btn-danger" onClick={() => remove(m)} disabled={rowAction.busy}>
                    Eliminar
                  </button>
                </td>
              </tr>
            ))}
            {list.data && monitors.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">Aún no hay monitores.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
