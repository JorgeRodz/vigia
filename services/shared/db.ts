import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  type QueryCommandInput,
} from '@aws-sdk/lib-dynamodb';
import type {
  CheckRecord,
  CheckStatus,
  DailyStats,
  DemoMode,
  Incident,
  Monitor,
} from './types.js';

export const TABLE = requireEnv('TABLE_NAME');

const CHECK_TTL_DAYS = 7;
const DAILY_TTL_DAYS = 90;

export const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Falta la variable de entorno ${name}`);
  return value;
}

const ttlInDays = (days: number): number => Math.floor(Date.now() / 1000) + days * 86_400;

/** Quita las claves internas de DynamoDB antes de devolver un objeto. */
function strip<T>(item: Record<string, unknown> | undefined): T | undefined {
  if (!item) return undefined;
  const { pk: _pk, sk: _sk, gsi1pk: _g1, gsi1sk: _g2, ttl: _ttl, ...rest } = item;
  return rest as T;
}

async function queryAll(input: QueryCommandInput, max = 5_000): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = [];
  let ExclusiveStartKey: Record<string, unknown> | undefined;
  do {
    const out = await doc.send(new QueryCommand({ ...input, ExclusiveStartKey }));
    items.push(...((out.Items ?? []) as Record<string, unknown>[]));
    ExclusiveStartKey = out.LastEvaluatedKey;
  } while (ExclusiveStartKey && items.length < max && !input.Limit);
  return items;
}

// ---------- Monitores ----------

export async function listMonitors(): Promise<Monitor[]> {
  const items = await queryAll({
    TableName: TABLE,
    IndexName: 'gsi1',
    KeyConditionExpression: 'gsi1pk = :p',
    ExpressionAttributeValues: { ':p': 'MONITORS' },
  });
  // El GSI proyecta todos los atributos: una sola consulta trae los monitores completos.
  return items.map((i) => strip<Monitor>(i)!);
}

export async function getMonitor(id: string): Promise<Monitor | undefined> {
  const out = await doc.send(new GetCommand({ TableName: TABLE, Key: { pk: `MON#${id}`, sk: 'META' } }));
  return strip<Monitor>(out.Item);
}

export async function putMonitor(m: Monitor): Promise<void> {
  await doc.send(
    new PutCommand({
      TableName: TABLE,
      Item: { pk: `MON#${m.id}`, sk: 'META', gsi1pk: 'MONITORS', gsi1sk: m.name, ...m },
    }),
  );
}

export async function deleteMonitor(id: string): Promise<void> {
  await doc.send(new DeleteCommand({ TableName: TABLE, Key: { pk: `MON#${id}`, sk: 'META' } }));
}

/** Actualiza solo los campos de estado que escribe el checker. */
export async function updateMonitorState(id: string, fields: Partial<Monitor>): Promise<void> {
  const entries = Object.entries(fields);
  const sets = entries.filter(([, v]) => v !== undefined);
  const removes = entries.filter(([, v]) => v === undefined).map(([k]) => k);
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  sets.forEach(([k, v], i) => {
    names[`#s${i}`] = k;
    values[`:s${i}`] = v;
  });
  removes.forEach((k, i) => (names[`#r${i}`] = k));
  let expr = '';
  if (sets.length) expr += `SET ${sets.map((_, i) => `#s${i} = :s${i}`).join(', ')}`;
  if (removes.length) expr += ` REMOVE ${removes.map((_, i) => `#r${i}`).join(', ')}`;
  if (!expr) return;
  await doc.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { pk: `MON#${id}`, sk: 'META' },
      UpdateExpression: expr.trim(),
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: Object.keys(values).length ? values : undefined,
      // Si el monitor se borró mientras se revisaba, no lo "resucitamos".
      ConditionExpression: 'attribute_exists(pk)',
    }),
  );
}

// ---------- Revisiones e historial ----------

export async function putCheck(c: CheckRecord): Promise<void> {
  await doc.send(
    new PutCommand({
      TableName: TABLE,
      Item: { pk: `MON#${c.monitorId}`, sk: `CHK#${c.at}`, ttl: ttlInDays(CHECK_TTL_DAYS), ...c },
    }),
  );
}

export async function listChecks(monitorId: string, sinceIso: string, limit?: number): Promise<CheckRecord[]> {
  const items = await queryAll({
    TableName: TABLE,
    KeyConditionExpression: 'pk = :p AND sk BETWEEN :from AND :to',
    ExpressionAttributeValues: { ':p': `MON#${monitorId}`, ':from': `CHK#${sinceIso}`, ':to': 'CHK#~' },
    ScanIndexForward: !limit, // con límite: las más recientes primero
    Limit: limit,
  });
  return items.map((i) => strip<CheckRecord>(i)!);
}

/** Suma la revisión al resumen del día (contadores atómicos con ADD). */
export async function addDailyStats(monitorId: string, at: string, status: CheckStatus, latencyMs = 0): Promise<void> {
  const date = at.slice(0, 10);
  await doc.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { pk: `MON#${monitorId}`, sk: `DAY#${date}` },
      UpdateExpression: 'ADD #total :one, #st :one, latencySum :lat SET #date = :date, #ttl = :ttl',
      ExpressionAttributeNames: { '#total': 'total', '#st': status.toLowerCase(), '#date': 'date', '#ttl': 'ttl' },
      ExpressionAttributeValues: { ':one': 1, ':lat': latencyMs, ':date': date, ':ttl': ttlInDays(DAILY_TTL_DAYS) },
    }),
  );
}

export async function listDailyStats(monitorId: string, fromDate: string): Promise<DailyStats[]> {
  const items = await queryAll({
    TableName: TABLE,
    KeyConditionExpression: 'pk = :p AND sk BETWEEN :from AND :to',
    ExpressionAttributeValues: { ':p': `MON#${monitorId}`, ':from': `DAY#${fromDate}`, ':to': 'DAY#~' },
  });
  return items.map((i) => ({
    date: String(i.date),
    total: Number(i.total ?? 0),
    up: Number(i.up ?? 0),
    degraded: Number(i.degraded ?? 0),
    down: Number(i.down ?? 0),
    latencySum: Number(i.latencySum ?? 0),
  }));
}

// ---------- Incidentes ----------

export async function putIncident(inc: Incident): Promise<void> {
  await doc.send(
    new PutCommand({
      TableName: TABLE,
      Item: { pk: `INC#${inc.id}`, sk: 'META', gsi1pk: 'INCIDENTS', gsi1sk: inc.startedAt, ...inc },
    }),
  );
}

export async function getIncident(id: string): Promise<Incident | undefined> {
  const out = await doc.send(new GetCommand({ TableName: TABLE, Key: { pk: `INC#${id}`, sk: 'META' } }));
  return strip<Incident>(out.Item);
}

export async function updateIncident(id: string, fields: Partial<Incident>): Promise<void> {
  const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
  if (!entries.length) return;
  await doc.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { pk: `INC#${id}`, sk: 'META' },
      UpdateExpression: `SET ${entries.map((_, i) => `#k${i} = :v${i}`).join(', ')}`,
      ExpressionAttributeNames: Object.fromEntries(entries.map(([k], i) => [`#k${i}`, k])),
      ExpressionAttributeValues: Object.fromEntries(entries.map(([, v], i) => [`:v${i}`, v])),
    }),
  );
}

export async function listIncidents(limit: number): Promise<Incident[]> {
  const items = await queryAll({
    TableName: TABLE,
    IndexName: 'gsi1',
    KeyConditionExpression: 'gsi1pk = :p',
    ExpressionAttributeValues: { ':p': 'INCIDENTS' },
    ScanIndexForward: false,
    Limit: limit,
  });
  return items.map((i) => strip<Incident>(i)!);
}

// ---------- Sitio de demostración ----------

export async function getDemoMode(): Promise<DemoMode> {
  const out = await doc.send(new GetCommand({ TableName: TABLE, Key: { pk: 'DEMO', sk: 'TARGET' } }));
  const mode = out.Item?.mode;
  return mode === 'slow' || mode === 'error' ? mode : 'ok';
}

export async function setDemoMode(mode: DemoMode): Promise<void> {
  await doc.send(
    new PutCommand({ TableName: TABLE, Item: { pk: 'DEMO', sk: 'TARGET', mode, updatedAt: new Date().toISOString() } }),
  );
}
