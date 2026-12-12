import { randomUUID } from 'node:crypto';
import { MetricUnit } from '@aws-lambda-powertools/metrics';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import type { Context } from 'aws-lambda';
import {
  addDailyStats,
  listMonitors,
  putCheck,
  putIncident,
  requireEnv,
  updateIncident,
  updateMonitorState,
} from '../shared/db.js';
import { logger, metrics } from '../shared/powertools.js';
import type { Incident, IncidentEvent, Monitor, ProbeResult } from '../shared/types.js';
import { probe } from './probe.js';

const DIAGNOSE_FUNCTION = requireEnv('DIAGNOSE_FUNCTION_NAME');
const lambda = new LambdaClient({});

/** Se ejecuta cada minuto desde EventBridge Scheduler. */
export async function handler(_event: unknown, context: Context): Promise<{ checked: number; failed: number }> {
  logger.addContext(context);
  const monitors = (await listMonitors()).filter((m) => m.enabled);
  const results = await Promise.allSettled(monitors.map(checkMonitor));

  let failed = 0;
  const probes: ProbeResult[] = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') probes.push(r.value);
    else {
      failed++;
      logger.error('Error revisando monitor', { monitorId: monitors[i]?.id, error: r.reason as Error });
    }
  });
  publishFleetMetrics(probes);
  logger.info('Ronda de revisiones terminada', { checked: monitors.length, failed });
  return { checked: monitors.length, failed };
}

async function checkMonitor(monitor: Monitor): Promise<ProbeResult> {
  const result = await probe(monitor);

  await Promise.all([
    putCheck({ monitorId: monitor.id, ...result }),
    addDailyStats(monitor.id, result.at, result.status, result.latencyMs),
  ]);
  publishMetrics(monitor, result);

  const openIncidentId = await handleTransition(monitor, result);

  await updateMonitorState(monitor.id, {
    status: result.status,
    lastCheckedAt: result.at,
    lastLatencyMs: result.latencyMs,
    lastHttpStatus: result.httpStatus,
    lastError: result.errorCode ? `${result.errorCode}: ${result.errorMessage ?? ''}`.trim() : undefined,
    tlsDaysLeft: result.tlsDaysLeft,
    openIncidentId,
  });
  return result;
}

/**
 * Abre, escala o cierra incidentes según el cambio de estado.
 * Devuelve el id del incidente abierto (o undefined si no hay ninguno).
 */
async function handleTransition(monitor: Monitor, result: ProbeResult): Promise<string | undefined> {
  const prev = monitor.status;
  const next = result.status;

  // Se cayó o se puso lento: abrimos incidente y pedimos diagnóstico a la IA.
  if (next !== 'UP' && !monitor.openIncidentId) {
    const incident: Incident = {
      id: randomUUID(),
      monitorId: monitor.id,
      monitorName: monitor.name,
      url: monitor.url,
      kind: next,
      status: 'OPEN',
      startedAt: result.at,
      evidence: result,
      diagnosisStatus: 'PENDING',
    };
    await putIncident(incident);
    await notify({ incidentId: incident.id, event: 'OPENED' });
    logger.warn('Incidente abierto', { monitorId: monitor.id, incidentId: incident.id, kind: next });
    return incident.id;
  }

  // Estaba lento y ahora está caído: escalamos y volvemos a diagnosticar con la nueva evidencia.
  if (next === 'DOWN' && prev === 'DEGRADED' && monitor.openIncidentId) {
    await updateIncident(monitor.openIncidentId, { kind: 'DOWN', evidence: result, diagnosisStatus: 'PENDING' });
    await notify({ incidentId: monitor.openIncidentId, event: 'ESCALATED' });
    logger.warn('Incidente escalado a caída', { monitorId: monitor.id, incidentId: monitor.openIncidentId });
    return monitor.openIncidentId;
  }

  // Se recuperó: cerramos el incidente y avisamos.
  if (next === 'UP' && monitor.openIncidentId) {
    await updateIncident(monitor.openIncidentId, { status: 'RESOLVED', resolvedAt: result.at });
    await notify({ incidentId: monitor.openIncidentId, event: 'RESOLVED' });
    logger.info('Incidente resuelto', { monitorId: monitor.id, incidentId: monitor.openIncidentId });
    return undefined;
  }

  return monitor.openIncidentId;
}

/** Invoca la Lambda de diagnóstico de forma asíncrona (no esperamos a la IA). */
async function notify(event: IncidentEvent): Promise<void> {
  await lambda.send(
    new InvokeCommand({
      FunctionName: DIAGNOSE_FUNCTION,
      InvocationType: 'Event',
      Payload: Buffer.from(JSON.stringify(event)),
    }),
  );
}

/**
 * Publica disponibilidad y latencia por monitor en CloudWatch (namespace "Vigia").
 * singleMetric() permite dimensiones distintas para cada sitio; MonitorName hace
 * legibles las gráficas del dashboard.
 */
function publishMetrics(monitor: Monitor, r: ProbeResult): void {
  const metric = metrics.singleMetric();
  metric.addDimensions({ MonitorId: monitor.id, MonitorName: monitor.name });
  metric.addMetric('Availability', MetricUnit.Percent, r.status === 'DOWN' ? 0 : 100);
  if (r.latencyMs !== undefined && r.status !== 'DOWN') {
    const latency = metrics.singleMetric();
    latency.addDimensions({ MonitorId: monitor.id, MonitorName: monitor.name });
    latency.addMetric('Latency', MetricUnit.Milliseconds, r.latencyMs);
  }
}

/**
 * Métricas de toda la ronda, sin dimensión por monitor. Son fijas aunque los
 * monitores cambien desde el panel, así que sirven para la alarma de anomalías.
 */
function publishFleetMetrics(results: ProbeResult[]): void {
  if (!results.length) return;
  const fleet = metrics.singleMetric();
  fleet.addMetric('MonitorsDown', MetricUnit.Count, results.filter((r) => r.status === 'DOWN').length);
  const latencies = results.filter((r) => r.status !== 'DOWN' && r.latencyMs !== undefined).map((r) => r.latencyMs as number);
  if (latencies.length) {
    const avg = latencies.reduce((a, b) => a + b, 0) / latencies.length;
    const latency = metrics.singleMetric();
    latency.addMetric('FleetLatency', MetricUnit.Milliseconds, Math.round(avg));
  }
}
