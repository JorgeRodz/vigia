import { publicApi } from './api';
import { IncidentList } from './components/Incidents';
import { MonitorCard } from './components/MonitorCard';
import { StatusIcon } from './components/StatusIcon';
import { Footer, Header } from './components/Layout';
import { fmtRelative } from './format';
import { useNow, usePolling } from './hooks';
import { OVERALL_TEXT, STATUS_META } from './status';

const REFRESH_MS = 30_000;

export function StatusPage() {
  const status = usePolling((signal) => publicApi.status(signal), REFRESH_MS);
  const incidents = usePolling((signal) => publicApi.incidents(10, signal), REFRESH_MS);
  const now = useNow(5_000);

  const s = status.data;
  const overall = s ? STATUS_META[s.overall] : null;
  const operational = s ? s.monitors.filter((m) => m.status === 'UP').length : 0;

  return (
    <>
      <Header />
      <main className="page">
        {!s ? (
          <section className="card banner">
            <p className="muted">{status.error ? 'No pudimos obtener el estado. Reintentando…' : 'Cargando estado de los servicios…'}</p>
          </section>
        ) : (
          <section className={`card banner tone-border-${overall!.tone}`} aria-live="polite">
            <StatusIcon tone={overall!.tone} size={32} />
            <div>
              <h1>{OVERALL_TEXT[s.overall]}</h1>
              <p className="muted">
                {operational} de {s.monitors.length} servicios operativos
                {status.updatedAt && <> · actualizado {fmtRelative(new Date(status.updatedAt).toISOString(), now)}</>}
                {status.error && <> · <span className="text-warning">sin conexión, mostrando los últimos datos</span></>}
              </p>
            </div>
          </section>
        )}

        <section aria-labelledby="servicios" className={status.loading && s ? 'is-refreshing' : undefined}>
          <h2 id="servicios">Servicios</h2>
          <div className="monitors">
            {s?.monitors.map((m) => (
              <MonitorCard key={m.id} monitor={m} today={s.generatedAt.slice(0, 10)} now={now} />
            ))}
          </div>
        </section>

        <section aria-labelledby="incidentes">
          <h2 id="incidentes">Incidentes recientes</h2>
          {incidents.data ? (
            <IncidentList incidents={incidents.data.incidents} now={now} />
          ) : (
            <p className="muted">{incidents.error ? 'No se pudieron cargar los incidentes.' : 'Cargando incidentes…'}</p>
          )}
        </section>
      </main>
      <Footer />
    </>
  );
}
