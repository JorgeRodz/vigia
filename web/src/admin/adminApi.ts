import type { Evidence, Incident, MonitorStatus } from '../api';
import { accessToken, SessionExpiredError } from './auth';

export type DemoMode = 'ok' | 'slow' | 'error';

export interface AdminMonitor {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  timeoutMs: number;
  degradedThresholdMs: number;
  status: MonitorStatus;
  lastCheckedAt?: string;
  lastLatencyMs?: number;
  lastHttpStatus?: number;
  lastError?: string;
  createdAt: string;
}

export interface MonitorInput {
  name: string;
  url: string;
  enabled: boolean;
  timeoutMs: number;
  degradedThresholdMs: number;
}

/** Evidencia completa de la revisión que abrió el incidente (solo para administradores). */
export interface FullEvidence extends Evidence {
  dnsMs?: number;
  errorMessage?: string;
  bodySnippet?: string;
  responseHeaders?: Record<string, string>;
  tlsIssuer?: string;
  resolvedIp?: string;
}

export interface AdminIncident extends Omit<Incident, 'evidence'> {
  evidence: FullEvidence;
}

export class AdminApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Llamada autenticada: envía el access token de Cognito que valida el autorizador JWT de API Gateway. */
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = await accessToken();
  const res = await fetch(path, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/json',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) throw new SessionExpiredError();
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new AdminApiError(res.status, data.error ?? `Error ${res.status}`);
  return data as T;
}

export const adminApi = {
  listMonitors: () => call<{ monitors: AdminMonitor[] }>('GET', '/api/admin/monitors'),
  createMonitor: (input: MonitorInput) => call<AdminMonitor>('POST', '/api/admin/monitors', input),
  updateMonitor: (id: string, changes: Partial<MonitorInput>) =>
    call<AdminMonitor>('PUT', `/api/admin/monitors/${encodeURIComponent(id)}`, changes),
  deleteMonitor: (id: string) => call<void>('DELETE', `/api/admin/monitors/${encodeURIComponent(id)}`),
  listIncidents: (limit = 10) => call<{ incidents: AdminIncident[] }>('GET', `/api/admin/incidents?limit=${limit}`),
  rediagnose: (incidentId: string) =>
    call<{ incidentId: string; diagnosisStatus: string }>('POST', `/api/admin/incidents/${encodeURIComponent(incidentId)}/diagnose`),
  getDemo: () => call<{ mode: DemoMode }>('GET', '/api/admin/demo'),
  setDemo: (mode: DemoMode) => call<{ mode: DemoMode }>('PUT', '/api/admin/demo', { mode }),
};
