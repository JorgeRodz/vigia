import type { Diagnosis, Incident } from '../api';
import { fmtDateTime, fmtDuration, fmtMs, modelLabel } from '../format';
import type { Tone } from '../status';
import { StatusIcon, StatusPill } from './StatusIcon';

const SEVERITY: Record<Diagnosis['severidad'], { label: string; tone: Tone }> = {
  baja: { label: 'Baja', tone: 'neutral' },
  media: { label: 'Media', tone: 'warning' },
  alta: { label: 'Alta', tone: 'serious' },
  critica: { label: 'Crítica', tone: 'critical' },
};

const CONFIDENCE: Record<Diagnosis['confianza'], string> = { baja: 'Baja', media: 'Media', alta: 'Alta' };

function evidenceSummary(inc: Incident): string {
  const e = inc.evidence;
  const parts: string[] = [];
  if (e.httpStatus) parts.push(`HTTP ${e.httpStatus}`);
  if (e.errorCode) parts.push(e.errorCode);
  if (e.latencyMs != null) parts.push(fmtMs(e.latencyMs));
  return parts.join(' · ');
}

function DiagnosisPanel({ incident }: { incident: Incident }) {
  if (incident.diagnosisStatus === 'PENDING') {
    return (
      <div className="ai ai--pending" role="status">
        <span className="spinner" aria-hidden="true" /> Analizando el incidente con IA…
      </div>
    );
  }
  if (incident.diagnosisStatus === 'FAILED' || !incident.diagnosis) {
    return <div className="ai ai--failed">No fue posible generar el diagnóstico automático para este incidente.</div>;
  }

  const d = incident.diagnosis;
  const sev = SEVERITY[d.severidad];
  return (
    <section className="ai" aria-label="Diagnóstico con IA">
      <header className="ai-head">
        <span className="ai-badge">
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 1l1.6 4.4L14 7l-4.4 1.6L8 13l-1.6-4.4L2 7l4.4-1.6z" />
          </svg>
          Diagnóstico con IA
        </span>
        <span className="ai-meta">
          <StatusPill tone={sev.tone} label={`Severidad ${sev.label.toLowerCase()}`} />
          <span className="muted">Confianza {CONFIDENCE[d.confianza].toLowerCase()}</span>
        </span>
      </header>

      <p className="ai-summary">{d.resumen}</p>
      <h4>Causa probable</h4>
      <p>{d.causaProbable}</p>
      {d.sugerencias.length > 0 && (
        <>
          <h4>Qué revisar</h4>
          <ol className="ai-steps">
            {d.sugerencias.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </>
      )}
      <p className="ai-foot muted">
        Generado por {modelLabel(d.modelo)} en Amazon Bedrock · {fmtDateTime(d.generadoEn)}
      </p>
    </section>
  );
}

function IncidentItem({ incident: inc, now }: { incident: Incident; now: number }) {
  const open = inc.status === 'OPEN';
  const kind = inc.kind === 'DOWN' ? 'Caída' : 'Degradación';
  const duration = fmtDuration((inc.resolvedAt ? Date.parse(inc.resolvedAt) : now) - Date.parse(inc.startedAt));
  const kindTone: Tone = inc.kind === 'DOWN' ? 'critical' : 'warning';

  return (
    <li className={`card incident${open ? ' is-open' : ''}`}>
      <header className="incident-head">
        <div>
          <h3>
            <StatusIcon tone={kindTone} />
            {kind} de {inc.monitorName}
          </h3>
          <p className="muted incident-time">
            {fmtDateTime(inc.startedAt)} · {open ? `en curso desde hace ${duration}` : `duró ${duration}`}
            {evidenceSummary(inc) && <> · {evidenceSummary(inc)}</>}
          </p>
        </div>
        <StatusPill tone={open ? 'critical' : 'good'} label={open ? 'Activo' : 'Resuelto'} />
      </header>

      <DiagnosisPanel incident={inc} />

      {(inc.evidence.bodySnippet || inc.evidence.errorMessage) && (
        <details className="evidence">
          <summary>Evidencia técnica</summary>
          {inc.evidence.errorMessage && <p className="muted">{inc.evidence.errorMessage}</p>}
          {inc.evidence.bodySnippet && <pre>{inc.evidence.bodySnippet}</pre>}
        </details>
      )}
    </li>
  );
}

export function IncidentList({ incidents, now }: { incidents: Incident[]; now: number }) {
  if (!incidents.length) {
    return <p className="card empty muted">Sin incidentes registrados. ¡Todo en orden!</p>;
  }
  return (
    <ol className="incidents">
      {incidents.map((inc) => (
        <IncidentItem key={inc.id} incident={inc} now={now} />
      ))}
    </ol>
  );
}
