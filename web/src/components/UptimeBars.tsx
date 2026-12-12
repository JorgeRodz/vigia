import { useState } from 'react';
import type { DayStat } from '../api';
import { fmtDay, fmtMs, fmtPct, shiftDate } from '../format';
import { DAY_LEVEL_META, dayLevel } from '../status';
import { StatusIcon } from './StatusIcon';

const DAYS = 30;

interface Props {
  days: DayStat[];
  /** Fecha (UTC) del día más reciente, YYYY-MM-DD. */
  today: string;
  uptime30d: number | null;
}

/** Una barra por día de los últimos 30; el detalle aparece al pasar el cursor o con el teclado. */
export function UptimeBars({ days, today, uptime30d }: Props) {
  const [active, setActive] = useState<number | null>(null);
  const byDate = new Map(days.map((d) => [d.date, d]));
  const slots = Array.from({ length: DAYS }, (_, i) => {
    const date = shiftDate(today, i - (DAYS - 1));
    return { date, stat: byDate.get(date) };
  });

  const activeSlot = active == null ? null : slots[active];
  const edge = active == null ? '' : active < 5 ? 'is-start' : active > DAYS - 6 ? 'is-end' : '';

  return (
    <div className="uptime">
      <div className="uptime-bars" role="list" aria-label="Disponibilidad diaria de los últimos 30 días">
        {slots.map(({ date, stat }, i) => {
          const level = dayLevel(stat);
          const meta = DAY_LEVEL_META[level];
          const label = `${fmtDay(date)}: ${meta.label}${stat?.uptime != null ? `, ${fmtPct(stat.uptime)} de disponibilidad` : ''}`;
          return (
            <span
              key={date}
              role="listitem"
              tabIndex={0}
              aria-label={label}
              className={`ubar ubar--${level}${active === i ? ' is-active' : ''}`}
              onPointerEnter={() => setActive(i)}
              onPointerLeave={() => setActive(null)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
            />
          );
        })}
      </div>

      {activeSlot && active != null && (
        <div className={`tooltip uptime-tooltip ${edge}`} style={{ left: `${((active + 0.5) / DAYS) * 100}%` }} role="presentation">
          <div className="tooltip-title">{fmtDay(activeSlot.date)}</div>
          <div className="tooltip-row">
            <StatusIcon tone={DAY_LEVEL_META[dayLevel(activeSlot.stat)].tone} size={12} />
            {DAY_LEVEL_META[dayLevel(activeSlot.stat)].label}
          </div>
          {activeSlot.stat && activeSlot.stat.uptime != null && (
            <dl className="tooltip-grid">
              <dt>Disponibilidad</dt>
              <dd>{fmtPct(activeSlot.stat.uptime)}</dd>
              <dt>Latencia prom.</dt>
              <dd>{fmtMs(activeSlot.stat.avgLatencyMs)}</dd>
              {activeSlot.stat.down > 0 && (
                <>
                  <dt>Caído</dt>
                  <dd>{activeSlot.stat.down} min</dd>
                </>
              )}
              {activeSlot.stat.degraded > 0 && (
                <>
                  <dt>Degradado</dt>
                  <dd>{activeSlot.stat.degraded} min</dd>
                </>
              )}
            </dl>
          )}
        </div>
      )}

      <div className="uptime-axis" aria-hidden="true">
        <span>Hace 30 días</span>
        <span className="uptime-axis-total">{fmtPct(uptime30d)} de disponibilidad</span>
        <span>Hoy</span>
      </div>
    </div>
  );
}
