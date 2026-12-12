import type { DayStat, MonitorStatus } from './api';

export type Tone = 'good' | 'warning' | 'serious' | 'critical' | 'neutral';

export const STATUS_META: Record<MonitorStatus, { label: string; tone: Tone }> = {
  UP: { label: 'Operativo', tone: 'good' },
  DEGRADED: { label: 'Degradado', tone: 'warning' },
  DOWN: { label: 'Caído', tone: 'critical' },
  PENDING: { label: 'Sin datos aún', tone: 'neutral' },
};

export const OVERALL_TEXT: Record<MonitorStatus, string> = {
  UP: 'Todos los sistemas operan con normalidad',
  DEGRADED: 'Algunos servicios responden con lentitud',
  DOWN: 'Hay servicios con interrupción',
  PENDING: 'Recopilando las primeras revisiones…',
};

export type DayLevel = 'ok' | 'minor' | 'major' | 'none';

/** Minutos caídos a partir de los cuales un día se marca como interrupción mayor. */
const MAJOR_DOWN_MINUTES = 5;

export function dayLevel(d: DayStat | undefined): DayLevel {
  if (!d || d.uptime == null) return 'none';
  if (d.down >= MAJOR_DOWN_MINUTES) return 'major';
  if (d.down > 0 || d.degraded > 0) return 'minor';
  return 'ok';
}

export const DAY_LEVEL_META: Record<DayLevel, { label: string; tone: Tone }> = {
  ok: { label: 'Sin incidentes', tone: 'good' },
  minor: { label: 'Incidente menor', tone: 'warning' },
  major: { label: 'Interrupción', tone: 'critical' },
  none: { label: 'Sin datos', tone: 'neutral' },
};
