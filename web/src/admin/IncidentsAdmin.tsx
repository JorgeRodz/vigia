import { useState } from 'react';
import { publicApi } from '../api';
import { StatusIcon, StatusPill } from '../components/StatusIcon';
import { fmtDateTime, modelLabel } from '../format';
import { usePolling } from '../hooks';
import { adminApi } from './adminApi';
import { useAction } from './context';

/** Incidentes recientes con la opción de volver a pedir el diagnóstico a la IA. */
export function IncidentsAdmin() {
  const [version, setVersion] = useState(0);
  const [requested, setRequested] = useState<string | null>(null);
  const action = useAction();
  // Mientras algún diagnóstico está en curso, consulta más seguido para mostrar el resultado en cuanto llegue.
  const [fast, setFast] = useState(false);
  const list = usePolling((signal) => publicApi.incidents(10, signal), fast ? 4_000 : 30_000, String(version));
  const incidents = list.data?.incidents ?? [];
  const anyPending = incidents.some((i) => i.diagnosisStatus === 'PENDING');
  if (anyPending !== fast) setFast(anyPending);

  const rediagnose = (id: string) => {
    void action.run(async () => {
      await adminApi.rediagnose(id);
      setRequested(id);
      setVersion((v) => v + 1);
    });
  };

  return (
    <section className="card" aria-labelledby="incidents-title">
      <header className="section-head">
        <div>
          <h2 id="incidents-title">Incidentes</h2>
          <p className="muted">
            Pide un nuevo diagnóstico, por ejemplo después de cambiar de modelo en Bedrock. El detalle completo se ve en la{' '}
            <a href="/">página pública</a>.
          </p>
        </div>
      </header>

      {action.error && <p className="alert" role="alert">{action.error}</p>}
      {!incidents.length && <p className="muted">{list.data ? 'Sin incidentes registrados.' : 'Cargando…'}</p>}

      <ul className="admin-incidents">
        {incidents.map((inc) => {
          const pending = inc.diagnosisStatus === 'PENDING';
          return (
            <li key={inc.id}>
              <div className="admin-incident-main">
                <strong>
                  <StatusIcon tone={inc.kind === 'DOWN' ? 'critical' : 'warning'} size={14} /> {inc.kind === 'DOWN' ? 'Caída' : 'Degradación'} de{' '}
                  {inc.monitorName}
                </strong>
                <span className="muted small">{fmtDateTime(inc.startedAt)}</span>
              </div>
              <StatusPill tone={inc.status === 'OPEN' ? 'critical' : 'good'} label={inc.status === 'OPEN' ? 'Activo' : 'Resuelto'} />
              <span className="admin-incident-ai small" aria-live="polite">
                {pending ? (
                  <>
                    <span className="spinner" aria-hidden="true" /> Analizando con IA…
                  </>
                ) : inc.diagnosisStatus === 'FAILED' || !inc.diagnosis ? (
                  <span className="text-warning">Sin diagnóstico</span>
                ) : (
                  <span className="muted">
                    {requested === inc.id ? 'Nuevo diagnóstico: ' : 'Diagnóstico: '}
                    {modelLabel(inc.diagnosis.modelo)}, severidad {inc.diagnosis.severidad}
                  </span>
                )}
              </span>
              <button type="button" className="btn btn-small" disabled={pending || action.busy} onClick={() => rediagnose(inc.id)}>
                Volver a diagnosticar
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
