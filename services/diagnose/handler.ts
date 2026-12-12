import { MetricUnit } from '@aws-lambda-powertools/metrics';
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import type { Context } from 'aws-lambda';
import { getIncident, getMonitor, listChecks, requireEnv, updateIncident } from '../shared/db.js';
import { logger, metrics } from '../shared/powertools.js';
import type { Diagnosis, Incident, IncidentEvent } from '../shared/types.js';
import { diagnose } from './ai.js';

const TOPIC_ARN = requireEnv('ALERTS_TOPIC_ARN');
const MODEL_IDS = [requireEnv('MODEL_ID'), process.env.FALLBACK_MODEL_ID].filter((m): m is string => Boolean(m));
const STATUS_PAGE_URL = process.env.STATUS_PAGE_URL ?? '';
const sns = new SNSClient({});

/** Invocada de forma asíncrona por el checker (o por la API para un diagnóstico manual). */
export async function handler(event: IncidentEvent, context: Context): Promise<void> {
  logger.addContext(context);
  logger.appendKeys({ incidentId: event.incidentId, event: event.event });

  const incident = await getIncident(event.incidentId);
  if (!incident) {
    logger.warn('El incidente no existe');
    return;
  }

  if (event.event === 'RESOLVED') {
    await publish(incident, buildResolvedMessage(incident));
    return;
  }

  const monitor = await getMonitor(incident.monitorId);
  const recent = await listChecks(incident.monitorId, '0', 10);
  const diagnosis = await diagnose(incident, recent, monitor?.degradedThresholdMs ?? 2_000, MODEL_IDS);

  await updateIncident(incident.id, { diagnosis, diagnosisStatus: diagnosis ? 'DONE' : 'FAILED' });
  metrics.singleMetric().addMetric(diagnosis ? 'DiagnosisSucceeded' : 'DiagnosisFailed', MetricUnit.Count, 1);

  if (event.event !== 'MANUAL') {
    await publish(incident, buildOpenedMessage(incident, diagnosis, event.event === 'ESCALATED'));
  }
}

async function publish(incident: Incident, message: { subject: string; body: string }): Promise<void> {
  await sns.send(new PublishCommand({ TopicArn: TOPIC_ARN, Subject: message.subject, Message: message.body }));
  logger.info('Alerta enviada', { subject: message.subject, monitorId: incident.monitorId });
}

/** El asunto de SNS para correo solo admite ASCII y menos de 100 caracteres. */
function subject(prefix: string, name: string): string {
  const ascii = name.normalize('NFD').replace(/[^\x20-\x7E]/g, '');
  return `[Vigia] ${prefix}: ${ascii}`.slice(0, 99);
}

function buildOpenedMessage(incident: Incident, d: Diagnosis | undefined, escalated: boolean) {
  const label = incident.kind === 'DOWN' ? 'CAIDO' : 'DEGRADADO';
  const e = incident.evidence;
  const lines = [
    `${incident.kind === 'DOWN' ? '🔴' : '🟡'} ${incident.monitorName} está ${incident.kind === 'DOWN' ? 'CAÍDO' : 'DEGRADADO (lento)'}${escalated ? ' — el incidente escaló de lento a caído' : ''}`,
    '',
    `URL: ${incident.url}`,
    `Inicio: ${formatDate(incident.startedAt)}`,
    `Evidencia: ${[
      e.httpStatus ? `HTTP ${e.httpStatus}` : undefined,
      e.latencyMs !== undefined ? `${e.latencyMs} ms` : undefined,
      e.errorCode ? `${e.errorCode} (${e.errorMessage ?? ''})` : undefined,
      e.tlsDaysLeft !== undefined ? `certificado TLS: ${e.tlsDaysLeft} días restantes` : undefined,
    ]
      .filter(Boolean)
      .join(' · ')}`,
    '',
  ];
  if (d) {
    lines.push(
      '🤖 Diagnóstico con IA',
      `Resumen: ${d.resumen}`,
      `Causa probable: ${d.causaProbable}`,
      `Severidad: ${d.severidad} · Confianza: ${d.confianza}`,
      '',
      'Sugerencias:',
      ...d.sugerencias.map((s, i) => `  ${i + 1}. ${s}`),
      '',
      `(Generado por ${d.modelo} en Amazon Bedrock. Verifica antes de actuar.)`,
    );
  } else {
    lines.push('No fue posible generar el diagnóstico automático esta vez.');
  }
  if (STATUS_PAGE_URL) lines.push('', `Página de estado: ${STATUS_PAGE_URL}`);
  return { subject: subject(label, incident.monitorName), body: lines.join('\n') };
}

function buildResolvedMessage(incident: Incident) {
  const end = incident.resolvedAt ?? new Date().toISOString();
  const minutes = Math.max(1, Math.round((Date.parse(end) - Date.parse(incident.startedAt)) / 60_000));
  const lines = [
    `🟢 ${incident.monitorName} volvió a funcionar.`,
    '',
    `URL: ${incident.url}`,
    `Duración del incidente: ${minutes} min (${formatDate(incident.startedAt)} → ${formatDate(end)})`,
  ];
  if (incident.diagnosis) lines.push(`Causa probable diagnosticada: ${incident.diagnosis.causaProbable}`);
  if (STATUS_PAGE_URL) lines.push('', `Página de estado: ${STATUS_PAGE_URL}`);
  return { subject: subject('RECUPERADO', incident.monitorName), body: lines.join('\n') };
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'medium', timeStyle: 'short' });
}
