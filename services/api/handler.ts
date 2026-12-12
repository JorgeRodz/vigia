import { randomUUID } from 'node:crypto';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2, Context } from 'aws-lambda';
import {
  deleteMonitor,
  getDemoMode,
  getIncident,
  getMonitor,
  listChecks,
  listDailyStats,
  listIncidents,
  listMonitors,
  putMonitor,
  requireEnv,
  setDemoMode,
  updateIncident,
} from '../shared/db.js';
import { logger } from '../shared/powertools.js';
import type { DemoMode, Incident, IncidentEvent, Monitor, MonitorStatus } from '../shared/types.js';
import { HttpError, parseMonitorInput, type MonitorInput } from './validation.js';

const DIAGNOSE_FUNCTION = requireEnv('DIAGNOSE_FUNCTION_NAME');
const MAX_MONITORS = 20;
const lambda = new LambdaClient({});

type Result = APIGatewayProxyResultV2;

/**
 * Una sola Lambda para toda la API. API Gateway (HTTP API) ya resolvió la ruta
 * y valida el JWT de Cognito en /api/admin/*; aquí solo despachamos por routeKey.
 */
export async function handler(event: APIGatewayProxyEventV2, context: Context): Promise<Result> {
  logger.addContext(context);
  try {
    return await route(event);
  } catch (err) {
    if (err instanceof HttpError) return json(err.statusCode, { error: err.message });
    logger.error('Error no controlado', { routeKey: event.routeKey, error: err as Error });
    return json(500, { error: 'Error interno' });
  }
}

async function route(event: APIGatewayProxyEventV2): Promise<Result> {
  const id = event.pathParameters?.id ?? '';
  switch (event.routeKey) {
    // ---------- Públicas ----------
    case 'GET /api/status':
      return json(200, await getStatus());
    case 'GET /api/monitors/{id}/checks':
      return json(200, await getChecks(id, event.queryStringParameters?.hours));
    case 'GET /api/incidents':
      return json(200, { incidents: (await listIncidents(incidentLimit(event))).map(toPublicIncident) });
    case 'GET /api/demo/target':
      return demoTarget();

    // ---------- Administración (requieren sesión) ----------
    case 'GET /api/admin/monitors':
      return json(200, { monitors: await listMonitors() });
    case 'POST /api/admin/monitors':
      return json(201, await createMonitor(parseBody(event)));
    case 'PUT /api/admin/monitors/{id}':
      return json(200, await editMonitor(id, parseBody(event)));
    case 'DELETE /api/admin/monitors/{id}':
      await deleteMonitor(id);
      return json(204);
    case 'GET /api/admin/incidents':
      return json(200, { incidents: await listIncidents(incidentLimit(event)) });
    case 'POST /api/admin/incidents/{id}/diagnose':
      return json(202, await rediagnose(id));
    case 'GET /api/admin/demo':
      return json(200, { mode: await getDemoMode() });
    case 'PUT /api/admin/demo':
      return json(200, { mode: await changeDemoMode(parseBody(event)) });
    default:
      throw new HttpError(404, 'Ruta no encontrada');
  }
}

// ---------- Página pública ----------

const SEVERITY: Record<MonitorStatus, number> = { UP: 0, PENDING: 0, DEGRADED: 1, DOWN: 2 };
const DAYS = 30;

async function getStatus() {
  const monitors = (await listMonitors()).filter((m) => m.enabled);
  const fromDate = new Date(Date.now() - (DAYS - 1) * 86_400_000).toISOString().slice(0, 10);

  const items = await Promise.all(
    monitors.map(async (m) => {
      const stats = await listDailyStats(m.id, fromDate);
      const total = stats.reduce((s, d) => s + d.total, 0);
      const available = stats.reduce((s, d) => s + d.up + d.degraded, 0);
      return {
        id: m.id,
        name: m.name,
        url: m.url,
        status: m.status,
        lastCheckedAt: m.lastCheckedAt,
        lastLatencyMs: m.lastLatencyMs,
        tlsDaysLeft: m.tlsDaysLeft,
        openIncidentId: m.openIncidentId,
        uptime30d: total ? round((available / total) * 100) : null,
        days: stats.map((d) => ({
          date: d.date,
          uptime: d.total ? round(((d.up + d.degraded) / d.total) * 100) : null,
          avgLatencyMs: d.up + d.degraded ? Math.round(d.latencySum / (d.up + d.degraded)) : null,
          down: d.down,
          degraded: d.degraded,
        })),
      };
    }),
  );

  const worst = items.reduce<MonitorStatus>((w, m) => (SEVERITY[m.status] > SEVERITY[w] ? m.status : w), 'UP');
  return { overall: worst, monitors: items.sort((a, b) => a.name.localeCompare(b.name)), generatedAt: new Date().toISOString() };
}

async function getChecks(monitorId: string, hoursParam?: string) {
  const monitor = await getMonitor(monitorId);
  if (!monitor) throw new HttpError(404, 'Monitor no encontrado');
  const hours = clampInt(hoursParam, 1, 72, 24);
  const since = new Date(Date.now() - hours * 3_600_000).toISOString();
  const checks = await listChecks(monitorId, since);
  return {
    monitorId,
    hours,
    degradedThresholdMs: monitor.degradedThresholdMs,
    checks: checks.map((c) => ({ at: c.at, status: c.status, latencyMs: c.latencyMs, httpStatus: c.httpStatus, errorCode: c.errorCode })),
  };
}

/**
 * Sitio de demostración que se monitorea a sí mismo para la demo en vivo.
 * Su comportamiento se cambia desde el panel de administración.
 */
async function demoTarget(): Promise<Result> {
  const mode = await getDemoMode();
  if (mode === 'slow') {
    await new Promise((r) => setTimeout(r, 3_500));
    return json(200, { status: 'ok', note: 'Respuesta lenta simulada' });
  }
  if (mode === 'error') {
    return {
      statusCode: 503,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '60', 'cache-control': 'no-store' },
      body: 'Service Unavailable: upstream connect error or disconnect/reset before headers. ' +
        'reset reason: connection failure, transport failure reason: delayed connect error: 111 ' +
        '(could not connect to PostgreSQL primary at db-primary:5432 - connection refused)',
    };
  }
  return json(200, { status: 'ok', service: 'Tienda Demo', version: '1.4.2' });
}

/**
 * Versión pública de un incidente: solo el resumen de la evidencia.
 * La IP, los headers, el texto de la respuesta y el mensaje de error pueden revelar
 * detalles internos del sitio monitoreado; esos quedan para el panel (/api/admin/incidents).
 */
function toPublicIncident(incident: Incident) {
  const { at, status, httpStatus, latencyMs, errorCode, tlsDaysLeft } = incident.evidence;
  return { ...incident, evidence: { at, status, httpStatus, latencyMs, errorCode, tlsDaysLeft } };
}

const incidentLimit = (event: APIGatewayProxyEventV2) => clampInt(event.queryStringParameters?.limit, 1, 50, 20);

// ---------- Administración ----------

async function createMonitor(body: unknown): Promise<Monitor> {
  const input = parseMonitorInput(body) as MonitorInput;
  const existing = await listMonitors();
  if (existing.length >= MAX_MONITORS) throw new HttpError(409, `Máximo ${MAX_MONITORS} monitores`);
  const monitor: Monitor = { id: randomUUID().slice(0, 8), ...input, status: 'PENDING', createdAt: new Date().toISOString() };
  await putMonitor(monitor);
  logger.info('Monitor creado', { monitorId: monitor.id, url: monitor.url });
  return monitor;
}

async function editMonitor(id: string, body: unknown): Promise<Monitor> {
  const current = await getMonitor(id);
  if (!current) throw new HttpError(404, 'Monitor no encontrado');
  const changes = parseMonitorInput(body, true);
  // Si cambia la URL, el historial de estado ya no aplica: reiniciamos a PENDING.
  const resetState = changes.url !== undefined && changes.url !== current.url;
  const updated: Monitor = { ...current, ...changes, ...(resetState ? { status: 'PENDING' as const } : {}) };
  await putMonitor(updated);
  return updated;
}

async function rediagnose(incidentId: string) {
  const incident = await getIncident(incidentId);
  if (!incident) throw new HttpError(404, 'Incidente no encontrado');
  await updateIncident(incidentId, { diagnosisStatus: 'PENDING' });
  const event: IncidentEvent = { incidentId, event: 'MANUAL' };
  await lambda.send(new InvokeCommand({ FunctionName: DIAGNOSE_FUNCTION, InvocationType: 'Event', Payload: Buffer.from(JSON.stringify(event)) }));
  return { incidentId, diagnosisStatus: 'PENDING' };
}

async function changeDemoMode(body: unknown): Promise<DemoMode> {
  const mode = (body as { mode?: unknown } | undefined)?.mode;
  if (mode !== 'ok' && mode !== 'slow' && mode !== 'error') throw new HttpError(400, 'mode debe ser ok, slow o error');
  await setDemoMode(mode);
  logger.info('Modo de demostración cambiado', { mode });
  return mode;
}

// ---------- Utilidades ----------

function parseBody(event: APIGatewayProxyEventV2): unknown {
  if (!event.body) return undefined;
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  if (raw.length > 10_000) throw new HttpError(413, 'Cuerpo demasiado grande');
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'JSON inválido');
  }
}

function json(statusCode: number, body?: unknown): Result {
  return {
    statusCode,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    body: body === undefined ? '' : JSON.stringify(body),
  };
}

function clampInt(v: string | undefined, min: number, max: number, fallback: number): number {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isNaN(n) ? fallback : Math.min(max, Math.max(min, n));
}

const round = (n: number) => Math.round(n * 100) / 100;
