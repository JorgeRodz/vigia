import type { Tone } from '../status';

const GLYPH: Record<Tone, string> = {
  good: 'M4.5 8.2l2.3 2.3 4.7-4.9',
  warning: 'M8 4.5v4.2M8 11.1v.1',
  serious: 'M8 4.5v4.2M8 11.1v.1',
  critical: 'M5.5 5.5l5 5M10.5 5.5l-5 5',
  neutral: 'M5 8h6',
};

/** Ícono de estado: el color nunca va solo, siempre acompaña a una forma y a un texto. */
export function StatusIcon({ tone, size = 16 }: { tone: Tone; size?: number }) {
  return (
    <svg className={`status-icon tone-${tone}`} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="8" className="status-icon-bg" />
      <path d={GLYPH[tone]} className="status-icon-glyph" />
    </svg>
  );
}

export function StatusPill({ tone, label }: { tone: Tone; label: string }) {
  return (
    <span className="pill">
      <StatusIcon tone={tone} size={14} />
      {label}
    </span>
  );
}
