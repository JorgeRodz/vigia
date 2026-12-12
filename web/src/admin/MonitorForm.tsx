import { useState } from 'react';
import type { AdminMonitor, MonitorInput } from './adminApi';

const EMPTY: MonitorInput = { name: '', url: 'https://', enabled: true, timeoutMs: 10_000, degradedThresholdMs: 2_000 };

interface Props {
  initial?: AdminMonitor;
  busy: boolean;
  error: string | null;
  onSubmit: (input: MonitorInput) => void;
  onCancel: () => void;
}

export function MonitorForm({ initial, busy, error, onSubmit, onCancel }: Props) {
  const [form, setForm] = useState<MonitorInput>(() =>
    initial
      ? { name: initial.name, url: initial.url, enabled: initial.enabled, timeoutMs: initial.timeoutMs, degradedThresholdMs: initial.degradedThresholdMs }
      : EMPTY,
  );
  const set = <K extends keyof MonitorInput>(key: K, value: MonitorInput[K]) => setForm((f) => ({ ...f, [key]: value }));

  return (
    <form
      className="monitor-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ ...form, name: form.name.trim(), url: form.url.trim() });
      }}
    >
      <h3>{initial ? `Editar ${initial.name}` : 'Nuevo monitor'}</h3>
      <div className="form-grid">
        <label className="field">
          <span>Nombre</span>
          <input required maxLength={60} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Mi tienda en línea" />
        </label>
        <label className="field">
          <span>URL</span>
          <input required type="url" value={form.url} onChange={(e) => set('url', e.target.value)} placeholder="https://ejemplo.com" />
          <small className="muted">Solo http(s) públicos: las direcciones internas se bloquean.</small>
        </label>
        <label className="field">
          <span>Umbral de degradado (ms)</span>
          <input type="number" required min={100} max={10_000} step={100} value={form.degradedThresholdMs} onChange={(e) => set('degradedThresholdMs', Number(e.target.value))} />
        </label>
        <label className="field">
          <span>Tiempo máximo de espera (ms)</span>
          <input type="number" required min={1_000} max={15_000} step={500} value={form.timeoutMs} onChange={(e) => set('timeoutMs', Number(e.target.value))} />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} />
        Revisar cada minuto
      </label>
      {error && <p className="alert" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Guardando…' : initial ? 'Guardar cambios' : 'Agregar monitor'}
        </button>
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
