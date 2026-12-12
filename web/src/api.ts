/** Tipos y llamadas a la API pública de Vigía (mismo origen: CloudFront → /api/*). */

export type MonitorStatus = 'UP' | 'DEGRADED' | 'DOWN' | 'PENDING';
export type CheckStatus = Exclude<MonitorStatus, 'PENDING'>;

export interface DayStat {
  date: string;
  uptime: number | null;
  avgLatencyMs: number | null;
  down: number;
  degraded: number;
}

export interface PublicMonitor {
  id: string;
  name: string;
  url: string;
  status: MonitorStatus;
  lastCheckedAt?: string;
  lastLatencyMs?: number;
  tlsDaysLeft?: number;
  openIncidentId?: string;
  uptime30d: number | null;
  days: DayStat[];
}

export interface StatusResponse {
  overall: MonitorStatus;
  monitors: PublicMonitor[];
  generatedAt: string;
}

export interface CheckPoint {
  at: string;
  status: CheckStatus;
  latencyMs?: number;
  httpStatus?: number;
  errorCode?: string;
}

export interface ChecksResponse {
  monitorId: string;
  hours: number;
  degradedThresholdMs: number;
  checks: CheckPoint[];
}

export interface Diagnosis {
  resumen: string;
  causaProbable: string;
  severidad: 'baja' | 'media' | 'alta' | 'critica';
  confianza: 'baja' | 'media' | 'alta';
  sugerencias: string[];
  modelo: string;
  generadoEn: string;
}

/** Resumen público de la evidencia (el detalle completo solo está en el panel). */
export interface Evidence {
  at: string;
  status: CheckStatus;
  httpStatus?: number;
  latencyMs?: number;
  errorCode?: string;
  tlsDaysLeft?: number;
}

export interface Incident {
  id: string;
  monitorId: string;
  monitorName: string;
  url: string;
  kind: 'DOWN' | 'DEGRADED';
  status: 'OPEN' | 'RESOLVED';
  startedAt: string;
  resolvedAt?: string;
  evidence: Evidence;
  diagnosisStatus: 'PENDING' | 'DONE' | 'FAILED';
  diagnosis?: Diagnosis;
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, { headers: { accept: 'application/json' }, signal });
  if (!res.ok) throw new ApiError(res.status, `La API respondió ${res.status}`);
  return (await res.json()) as T;
}

export const publicApi = {
  status: (signal?: AbortSignal) => apiGet<StatusResponse>('/api/status', signal),
  checks: (monitorId: string, hours: number, signal?: AbortSignal) =>
    apiGet<ChecksResponse>(`/api/monitors/${encodeURIComponent(monitorId)}/checks?hours=${hours}`, signal),
  incidents: (limit: number, signal?: AbortSignal) =>
    apiGet<{ incidents: Incident[] }>(`/api/incidents?limit=${limit}`, signal),
};
