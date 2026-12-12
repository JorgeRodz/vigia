/** Formato de números, fechas y duraciones en español (México). */

const LOCALE = 'es-MX';
const int = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });
const pct = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 });
const rel = new Intl.RelativeTimeFormat('es', { numeric: 'auto', style: 'long' });
const dateTime = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });
const time = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit', hour12: false });
const dayUtc = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export const fmtInt = (n: number) => int.format(n);
export const fmtMs = (ms: number | null | undefined) => (ms == null ? '—' : `${int.format(Math.round(ms))} ms`);
export const fmtPct = (p: number | null | undefined) => (p == null ? '—' : `${pct.format(p)} %`);
export const fmtDateTime = (iso: string) => dateTime.format(new Date(iso));
export const fmtTime = (d: Date | number) => time.format(d);
/** Las estadísticas diarias se guardan por fecha UTC (YYYY-MM-DD). */
export const fmtDay = (date: string) => dayUtc.format(new Date(`${date}T12:00:00Z`));

export function fmtRelative(iso: string, now: number): string {
  const diffS = Math.round((Date.parse(iso) - now) / 1000);
  const abs = Math.abs(diffS);
  if (abs < 60) return rel.format(diffS, 'second');
  if (abs < 3600) return rel.format(Math.round(diffS / 60), 'minute');
  if (abs < 86_400) return rel.format(Math.round(diffS / 3600), 'hour');
  return rel.format(Math.round(diffS / 86_400), 'day');
}

export function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}

export function hostOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname === '/' ? u.host : `${u.host}${u.pathname}`;
  } catch {
    return url;
  }
}

/** Nombre legible del modelo de Bedrock que generó el diagnóstico. */
export function modelLabel(modelId: string): string {
  if (modelId.includes('nova-lite')) return 'Amazon Nova Lite';
  if (modelId.includes('nova-pro')) return 'Amazon Nova Pro';
  if (modelId.includes('claude-haiku-4-5')) return 'Claude Haiku 4.5';
  if (modelId.includes('claude-sonnet-4-6')) return 'Claude Sonnet 4.6';
  return modelId;
}

/** Suma días a una fecha YYYY-MM-DD (en UTC). */
export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
