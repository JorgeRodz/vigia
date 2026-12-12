import { useContext, useEffect, useState } from 'react';
import { StatusIcon, StatusPill } from '../components/StatusIcon';
import { fmtDateTime, fmtMs, modelLabel } from '../format';
import { usePolling } from '../hooks';
import { adminApi, type FullEvidence } from './adminApi';
import { SessionExpiredError } from './auth';
import { SessionContext, useAction } from './context';

/** Evidencia técnica completa: solo visible para administradores. */
function EvidenceDetails({ evidence: e }: { evidence: FullEvidence }) {
  const rows: [string, string | undefined][] = [
    ['Código HTTP', e.httpStatus?.toString()],
    ['Código de error', e.errorCode],
    ['Latencia', e.latencyMs != null ? fmtMs(e.latencyMs) : undefined],
    ['DNS', e.dnsMs != null ? fmtMs(e.dnsMs) : undefined],
    ['IP resuelta', e.resolvedIp],
    ['Certificado', e.tlsIssuer ? `${e.tlsIssuer}${e.tlsDaysLeft != null ? ` · ${e.tlsDaysLeft} días` : ''}` : undefined],
  ];
  const headers = Object.entries(e.responseHeaders ?? {});
  return (
    <details className="evidence">
      <summary>Evidencia técnica</summary>
      <dl className="evidence-grid">
        {rows
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>
      {e.errorMessage && <p className="muted">{e.errorMessage}</p>}
      {e.bodySnippet && (
        <>
          <h4>Respuesta del sitio</h4>
          <pre>{e.bodySnippet}</pre>
        </>
      )}
      {headers.length > 0 && (
        <>
          <h4>Headers</h4>
          <pre>{headers.map(([k, v]) => `${k}: ${v}`).join('\n')}</pre>
        </>
      )}
    </details>
  );
}

/** Incidentes recientes con la opción de volver a pedir el diagnóstico a la IA. */
export function IncidentsAdmin() {
  const [version, setVersion] = useState(0);
  const [requested, setRequested] = useState<string | null>(null);
  const action = useAction();
  // Mientras algún diagnóstico está en curso, consulta más seguido para mostrar el resultado en cuanto llegue.
  const [fast, setFast] = useState(false);
  const list = usePolling(() => adminApi.listIncidents(10), fast ? 4_000 : 30_000, String(version));
  const incidents = list.data?.incidents ?? [];
  const anyPending = incidents.some((i) => i.diagnosisStatus === 'PENDING');
  const { onSessionExpired } = useContext(SessionContext);
  useEffect(() => {
    if (list.error instanceof SessionExpiredError) onSessionExpired();
  }, [list.error, onSessionExpired]);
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
            Pide un nuevo diagnóstico (por ejemplo, después de cambiar de modelo en Bedrock) y revisa la evidencia técnica, que no
            se muestra en la <a href="/">página pública</a>.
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
              <div className="admin-incident-evidence">
                <EvidenceDetails evidence={inc.evidence} />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
