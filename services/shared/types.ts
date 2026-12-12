/**
 * Modelo de datos de Vigía (single-table design en DynamoDB).
 *
 * | Entidad    | pk              | sk                 | gsi1pk     | gsi1sk      |
 * |------------|-----------------|--------------------|------------|-------------|
 * | Monitor    | MON#<id>        | META               | MONITORS   | <name>      |
 * | Revisión   | MON#<id>        | CHK#<iso>          | -          | -           |
 * | Resumen/día| MON#<id>        | DAY#<yyyy-mm-dd>   | -          | -           |
 * | Incidente  | INC#<id>        | META               | INCIDENTS  | <startedAt> |
 * | Demo       | DEMO            | TARGET             | -          | -           |
 */

export type MonitorStatus = 'UP' | 'DEGRADED' | 'DOWN' | 'PENDING';
export type CheckStatus = Exclude<MonitorStatus, 'PENDING'>;

export interface Monitor {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  /** Tiempo máximo de espera de la petición. */
  timeoutMs: number;
  /** Arriba de esta latencia el servicio se considera degradado. */
  degradedThresholdMs: number;
  status: MonitorStatus;
  lastCheckedAt?: string;
  lastLatencyMs?: number;
  lastHttpStatus?: number;
  lastError?: string;
  tlsDaysLeft?: number;
  openIncidentId?: string;
  createdAt: string;
}

export interface ProbeResult {
  at: string;
  status: CheckStatus;
  httpStatus?: number;
  latencyMs?: number;
  dnsMs?: number;
  /** Código técnico del error (ENOTFOUND, ECONNREFUSED, TIMEOUT, CERT_HAS_EXPIRED…). */
  errorCode?: string;
  errorMessage?: string;
  /** Primeros bytes de la respuesta, para dar contexto al diagnóstico. */
  bodySnippet?: string;
  responseHeaders?: Record<string, string>;
  tlsDaysLeft?: number;
  tlsIssuer?: string;
  resolvedIp?: string;
}

export interface CheckRecord extends ProbeResult {
  monitorId: string;
}

export interface DailyStats {
  date: string;
  total: number;
  up: number;
  degraded: number;
  down: number;
  latencySum: number;
}

export type IncidentKind = 'DOWN' | 'DEGRADED';

export interface Diagnosis {
  resumen: string;
  causaProbable: string;
  severidad: 'baja' | 'media' | 'alta' | 'critica';
  confianza: 'baja' | 'media' | 'alta';
  sugerencias: string[];
  modelo: string;
  generadoEn: string;
}

export interface Incident {
  id: string;
  monitorId: string;
  monitorName: string;
  url: string;
  kind: IncidentKind;
  status: 'OPEN' | 'RESOLVED';
  startedAt: string;
  resolvedAt?: string;
  /** Revisión que abrió el incidente. */
  evidence: ProbeResult;
  diagnosisStatus: 'PENDING' | 'DONE' | 'FAILED';
  diagnosis?: Diagnosis;
}

export type DemoMode = 'ok' | 'slow' | 'error';

/**
 * Evento que recibe la Lambda de diagnóstico.
 * - OPENED / ESCALATED: diagnostica y envía alerta.
 * - RESOLVED: envía aviso de recuperación.
 * - MANUAL: vuelve a diagnosticar desde el panel, sin enviar correo.
 */
export interface IncidentEvent {
  incidentId: string;
  event: 'OPENED' | 'ESCALATED' | 'RESOLVED' | 'MANUAL';
}
