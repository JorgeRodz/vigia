import { useEffect, useState } from 'react';
import { publicApi } from '../api';
import { StatusPill } from '../components/StatusIcon';
import { fmtMs, fmtRelative } from '../format';
import { useNow, usePolling } from '../hooks';
import { STATUS_META } from '../status';
import { adminApi, type DemoMode } from './adminApi';
import { useAction } from './context';

const MODES: { mode: DemoMode; title: string; detail: string }[] = [
  { mode: 'ok', title: 'Normal', detail: 'Responde 200 al instante.' },
  { mode: 'slow', title: 'Lenta', detail: 'Tarda 3.5 s: Vigía la marca como degradada.' },
  { mode: 'error', title: 'Con error', detail: 'Responde 503 con una falla de base de datos.' },
];

/** Interruptor de la Tienda Demo: provoca incidentes reales para la demostración en vivo. */
export function DemoControl() {
  const [mode, setMode] = useState<DemoMode | null>(null);
  const { busy, error, run } = useAction();
  const now = useNow(5_000);
  const status = usePolling((signal) => publicApi.status(signal), 10_000);
  const target = status.data?.monitors.find((m) => m.url.endsWith('/api/demo/target'));

  useEffect(() => {
    void run(async () => setMode((await adminApi.getDemo()).mode));
  }, [run]);

  const change = (next: DemoMode) => {
    if (next === mode) return;
    void run(async () => setMode((await adminApi.setDemo(next)).mode));
  };

  return (
    <section className="card" aria-labelledby="demo-title">
      <header className="section-head">
        <div>
          <h2 id="demo-title">Tienda Demo</h2>
          <p className="muted">Cambia su comportamiento para provocar un incidente real y ver a Vigía reaccionar.</p>
        </div>
        {target && (
          <div className="demo-live">
            <span className="muted">Vigía la ve</span>
            <StatusPill tone={STATUS_META[target.status].tone} label={STATUS_META[target.status].label} />
          </div>
        )}
      </header>

      <div className="segmented" role="radiogroup" aria-label="Modo de la Tienda Demo">
        {MODES.map((m) => (
          <button
            key={m.mode}
            type="button"
            role="radio"
            aria-checked={mode === m.mode}
            className={`segment segment--${m.mode}${mode === m.mode ? ' is-selected' : ''}`}
            disabled={busy || mode === null}
            onClick={() => change(m.mode)}
          >
            <strong>{m.title}</strong>
            <span>{m.detail}</span>
          </button>
        ))}
      </div>

      {error && <p className="alert" role="alert">{error}</p>}
      <p className="muted small">
        Vigía revisa cada minuto: el problema se detecta en 1–2 min, se abre el incidente, la IA lo diagnostica y llega el correo.
        {target?.lastCheckedAt && (
          <> Última revisión {fmtRelative(target.lastCheckedAt, now)} ({fmtMs(target.lastLatencyMs)}).</>
        )}
      </p>
    </section>
  );
}
