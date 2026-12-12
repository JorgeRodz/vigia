import { useState } from 'react';
import { publicApi, type PublicMonitor } from '../api';
import { fmtMs, fmtPct, fmtRelative, hostOf } from '../format';
import { usePolling } from '../hooks';
import { STATUS_META } from '../status';
import { LatencyChart } from './LatencyChart';
import { StatusPill } from './StatusIcon';
import { UptimeBars } from './UptimeBars';

const HOURS = 24;
const TLS_WARNING_DAYS = 14;

function LatencyPanel({ monitorId }: { monitorId: string }) {
  const { data, error, loading, updatedAt } = usePolling((signal) => publicApi.checks(monitorId, HOURS, signal), 60_000, monitorId);
  if (!data) {
    return <p className="muted panel-msg">{error ? 'No se pudo cargar la latencia.' : 'Cargando latencia…'}</p>;
  }
  return (
    <div className={loading ? 'is-refreshing' : undefined}>
      <LatencyChart checks={data.checks} hours={data.hours} thresholdMs={data.degradedThresholdMs} now={updatedAt ?? Date.now()} />
    </div>
  );
}

export function MonitorCard({ monitor: m, today, now }: { monitor: PublicMonitor; today: string; now: number }) {
  // Los servicios con problemas abren su gráfica de entrada: es lo primero que alguien quiere ver.
  const [open, setOpen] = useState(m.status === 'DOWN' || m.status === 'DEGRADED');
  const meta = STATUS_META[m.status];
  const panelId = `latency-${m.id}`;
  const tlsWarn = m.tlsDaysLeft != null && m.tlsDaysLeft < TLS_WARNING_DAYS;

  return (
    <article className={`card monitor tone-border-${meta.tone}`} aria-labelledby={`name-${m.id}`}>
      <header className="monitor-head">
        <div className="monitor-id">
          <h3 id={`name-${m.id}`}>{m.name}</h3>
          <a className="monitor-url" href={m.url} target="_blank" rel="noopener noreferrer">
            {hostOf(m.url)}
          </a>
        </div>
        <StatusPill tone={meta.tone} label={meta.label} />
      </header>

      <dl className="facts">
        <div>
          <dt>Disponibilidad (30 d)</dt>
          <dd>{fmtPct(m.uptime30d)}</dd>
        </div>
        <div>
          <dt>Última latencia</dt>
          <dd>{fmtMs(m.lastLatencyMs)}</dd>
        </div>
        <div>
          <dt>Certificado SSL</dt>
          <dd className={tlsWarn ? 'text-warning' : undefined}>
            {m.tlsDaysLeft == null ? '—' : m.tlsDaysLeft < 0 ? 'Vencido' : `Vence en ${m.tlsDaysLeft} días`}
          </dd>
        </div>
        <div>
          <dt>Última revisión</dt>
          <dd>{m.lastCheckedAt ? fmtRelative(m.lastCheckedAt, now) : '—'}</dd>
        </div>
      </dl>

      <UptimeBars days={m.days} today={today} uptime30d={m.uptime30d} />

      <button type="button" className="link-btn" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
        <span className={`chevron${open ? ' is-open' : ''}`} aria-hidden="true" />
        {open ? 'Ocultar latencia' : 'Ver latencia de las últimas 24 h'}
      </button>
      {open && (
        <div id={panelId} className="monitor-panel">
          <LatencyPanel monitorId={m.id} />
        </div>
      )}
    </article>
  );
}
