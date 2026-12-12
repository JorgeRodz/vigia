import { useMemo, useState } from 'react';
import type { CheckPoint, CheckStatus } from '../api';
import { fmtInt, fmtMs, fmtTime } from '../format';
import { useElementWidth } from '../hooks';
import { STATUS_META } from '../status';
import { StatusIcon } from './StatusIcon';

const BUCKET_MS = 5 * 60_000;
const HEIGHT = 190;
const M = { top: 24, right: 14, bottom: 24, left: 52 };

interface Bucket {
  t: number;
  avg: number | null;
  max: number | null;
  count: number;
  down: number;
  degraded: number;
  status: CheckStatus | null;
}

interface Props {
  checks: CheckPoint[];
  hours: number;
  thresholdMs: number;
  /** Momento de la última consulta; fija el borde derecho del eje. */
  now: number;
}

function bucketize(checks: CheckPoint[], hours: number, now: number): { start: number; end: number; buckets: Bucket[] } {
  const end = Math.ceil(now / BUCKET_MS) * BUCKET_MS;
  const n = (hours * 3_600_000) / BUCKET_MS;
  const start = end - n * BUCKET_MS;
  const acc = Array.from({ length: n }, (_, i) => ({ t: start + i * BUCKET_MS, sum: 0, lat: 0, max: 0, count: 0, down: 0, degraded: 0 }));

  for (const c of checks) {
    const i = Math.floor((Date.parse(c.at) - start) / BUCKET_MS);
    const b = acc[i];
    if (!b) continue;
    b.count++;
    if (c.status === 'DOWN') {
      b.down++;
      continue;
    }
    if (c.status === 'DEGRADED') b.degraded++;
    if (c.latencyMs != null) {
      b.sum += c.latencyMs;
      b.lat++;
      b.max = Math.max(b.max, c.latencyMs);
    }
  }

  const buckets = acc.map((b) => ({
    t: b.t,
    avg: b.lat ? b.sum / b.lat : null,
    max: b.lat ? b.max : null,
    count: b.count,
    down: b.down,
    degraded: b.degraded,
    status: (b.count ? (b.down ? 'DOWN' : b.degraded ? 'DEGRADED' : 'UP') : null) as CheckStatus | null,
  }));
  return { start, end, buckets };
}

function niceStep(raw: number): number {
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

/** Gráfica de línea de latencia (una sola serie) con cruz de lectura, umbral y caídas marcadas. */
export function LatencyChart({ checks, hours, thresholdMs, now }: Props) {
  const [wrapRef, width] = useElementWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);

  const { start, end, buckets } = useMemo(() => bucketize(checks, hours, now), [checks, hours, now]);

  const summary = useMemo(() => {
    const lat = checks.filter((c) => c.status !== 'DOWN' && c.latencyMs != null).map((c) => c.latencyMs as number);
    const failed = checks.filter((c) => c.status === 'DOWN').length;
    return {
      avg: lat.length ? lat.reduce((a, b) => a + b, 0) / lat.length : null,
      p95: percentile(lat, 95),
      total: checks.length,
      failed,
    };
  }, [checks]);

  const maxAvg = Math.max(0, ...buckets.map((b) => b.avg ?? 0));
  // El umbral solo se dibuja si queda cerca de los datos; si no, aplastaría la línea.
  const showThreshold = maxAvg >= thresholdMs * 0.5;
  const top = Math.max(showThreshold ? Math.max(maxAvg, thresholdMs) * 1.1 : maxAvg * 1.15, 100);
  const step = niceStep(top / 4);
  const yMax = Math.ceil(top / step) * step;
  const yTicks = Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step);

  const plotW = Math.max(0, width - M.left - M.right);
  const plotH = HEIGHT - M.top - M.bottom;
  const x = (t: number) => M.left + ((t - start) / (end - start)) * plotW;
  const y = (v: number) => M.top + plotH - (v / yMax) * plotH;
  const mid = (b: Bucket) => b.t + BUCKET_MS / 2;
  const baseline = M.top + plotH;

  // Segmentos continuos: los huecos (sin datos o caído) cortan la línea en lugar de inventar valores.
  const segments: Bucket[][] = [];
  let current: Bucket[] = [];
  for (const b of buckets) {
    if (b.avg == null) {
      if (current.length) segments.push(current);
      current = [];
    } else current.push(b);
  }
  if (current.length) segments.push(current);

  const linePath = segments.map((seg) => seg.map((b, i) => `${i ? 'L' : 'M'}${x(mid(b)).toFixed(1)},${y(b.avg as number).toFixed(1)}`).join('')).join('');
  const areaPath = segments
    .map((seg) => {
      const first = x(mid(seg[0])).toFixed(1);
      const last = x(mid(seg[seg.length - 1])).toFixed(1);
      return `M${first},${baseline}${seg.map((b) => `L${x(mid(b)).toFixed(1)},${y(b.avg as number).toFixed(1)}`).join('')}L${last},${baseline}Z`;
    })
    .join('');

  const xTicks: number[] = [];
  const stepH = hours <= 6 ? 1 : hours <= 24 ? 6 : 12;
  for (let t = Math.ceil(start / 3_600_000) * 3_600_000; t <= end; t += 3_600_000) {
    if (new Date(t).getHours() % stepH === 0) xTicks.push(t);
  }

  const n = buckets.length;
  const indexFromX = (px: number) => Math.max(0, Math.min(n - 1, Math.floor(((px - M.left) / plotW) * n)));
  const activeBucket = active == null ? null : buckets[active];
  const maxBucket = buckets.reduce<Bucket | null>((m, b) => (b.avg != null && (!m || b.avg > (m.avg as number)) ? b : m), null);

  const onKey = (e: React.KeyboardEvent) => {
    const keys: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, PageUp: -12, PageDown: 12 };
    if (e.key in keys) {
      e.preventDefault();
      setActive((a) => Math.max(0, Math.min(n - 1, (a ?? n - 1) + keys[e.key])));
    } else if (e.key === 'Home') setActive(0);
    else if (e.key === 'End') setActive(n - 1);
    else if (e.key === 'Escape') setActive(null);
  };

  const hourly = useMemo(() => {
    const rows: { t: number; avg: number | null; count: number; down: number }[] = [];
    for (let i = 0; i < buckets.length; i += 12) {
      const group = buckets.slice(i, i + 12);
      const withLat = group.filter((b) => b.avg != null);
      rows.push({
        t: group[0].t,
        avg: withLat.length ? withLat.reduce((s, b) => s + (b.avg as number), 0) / withLat.length : null,
        count: group.reduce((s, b) => s + b.count, 0),
        down: group.reduce((s, b) => s + b.down, 0),
      });
    }
    return rows.reverse();
  }, [buckets]);

  const ariaLabel = `Latencia de las últimas ${hours} horas: promedio ${fmtMs(summary.avg)}, máximo ${fmtMs(maxBucket?.avg)}, ${summary.failed} revisiones fallidas de ${summary.total}.`;

  return (
    <div className="latency">
      <dl className="stat-row">
        <div className="stat">
          <dt>Latencia promedio</dt>
          <dd>{fmtMs(summary.avg)}</dd>
        </div>
        <div className="stat">
          <dt>Percentil 95</dt>
          <dd>{fmtMs(summary.p95)}</dd>
        </div>
        <div className="stat">
          <dt>Revisiones</dt>
          <dd>{fmtInt(summary.total)}</dd>
        </div>
        <div className="stat">
          <dt>Fallidas</dt>
          <dd>{fmtInt(summary.failed)}</dd>
        </div>
      </dl>

      <div className="chart" ref={wrapRef}>
        {width > 0 && (
          <svg
            width={width}
            height={HEIGHT}
            viewBox={`0 0 ${width} ${HEIGHT}`}
            role="img"
            aria-label={ariaLabel}
            tabIndex={0}
            onKeyDown={onKey}
            onBlur={() => setActive(null)}
            onPointerMove={(e) => setActive(indexFromX(e.clientX - e.currentTarget.getBoundingClientRect().left))}
            onPointerLeave={() => setActive(null)}
          >
            <g className="grid">
              {yTicks.map((v) => (
                <g key={v}>
                  <line x1={M.left} x2={M.left + plotW} y1={y(v)} y2={y(v)} className={v === 0 ? 'axis-line' : 'grid-line'} />
                  <text x={M.left - 8} y={y(v)} dy="0.32em" textAnchor="end" className="tick">
                    {fmtInt(v)}
                  </text>
                </g>
              ))}
              {xTicks.map((t) => (
                <text key={t} x={x(t)} y={HEIGHT - 6} textAnchor="middle" className="tick">
                  {fmtTime(t)}
                </text>
              ))}
              <text x={M.left - 8} y={M.top - 12} textAnchor="end" className="tick tick-unit">
                ms
              </text>
            </g>

            <path d={areaPath} className="series-area" />
            <path d={linePath} className="series-line" />

            {showThreshold && (
              <g className="threshold">
                <line x1={M.left} x2={M.left + plotW} y1={y(thresholdMs)} y2={y(thresholdMs)} />
                <text x={M.left + plotW} y={y(thresholdMs) - 5} textAnchor="end">
                  Umbral de degradado · {fmtMs(thresholdMs)}
                </text>
              </g>
            )}

            {buckets.map((b) =>
              b.down ? <circle key={b.t} cx={x(mid(b))} cy={baseline} r={4} className="marker marker--down" /> : null,
            )}

            {activeBucket && (
              <g className="crosshair">
                <line x1={x(mid(activeBucket))} x2={x(mid(activeBucket))} y1={M.top} y2={baseline} />
                {activeBucket.avg != null && <circle cx={x(mid(activeBucket))} cy={y(activeBucket.avg)} r={4} className="marker marker--line" />}
              </g>
            )}
          </svg>
        )}

        {activeBucket && active != null && (
          <div
            className={`tooltip chart-tooltip ${x(mid(activeBucket)) > width * 0.65 ? 'is-left' : ''}`}
            style={{ left: x(mid(activeBucket)) }}
            role="presentation"
          >
            <div className="tooltip-title">
              {fmtTime(activeBucket.t)} – {fmtTime(activeBucket.t + BUCKET_MS)}
            </div>
            {activeBucket.count === 0 ? (
              <div className="tooltip-row muted">Sin revisiones</div>
            ) : (
              <>
                <div className="tooltip-value">
                  <span className="key-line" />
                  <strong>{fmtMs(activeBucket.avg)}</strong>
                  <span className="muted">promedio</span>
                </div>
                {activeBucket.status && (
                  <div className="tooltip-row">
                    <StatusIcon tone={STATUS_META[activeBucket.status].tone} size={12} />
                    {STATUS_META[activeBucket.status].label}
                    {activeBucket.down > 0 && ` · ${activeBucket.down} de ${activeBucket.count} fallidas`}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      <p className="chart-note muted">
        Promedio por tramos de 5 minutos.
        {summary.failed > 0 && ' Los puntos rojos sobre el eje marcan revisiones fallidas.'}
        {!showThreshold && ` El umbral de degradado (${fmtMs(thresholdMs)}) queda fuera de escala.`}
      </p>

      <details className="data-table">
        <summary>Ver datos en tabla</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Hora</th>
              <th scope="col">Latencia promedio</th>
              <th scope="col">Revisiones</th>
              <th scope="col">Fallidas</th>
            </tr>
          </thead>
          <tbody>
            {hourly.map((r) => (
              <tr key={r.t}>
                <td>{fmtTime(r.t)}</td>
                <td>{fmtMs(r.avg)}</td>
                <td>{fmtInt(r.count)}</td>
                <td>{fmtInt(r.down)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
