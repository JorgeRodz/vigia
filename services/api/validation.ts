import { isIP } from 'node:net';
import { isPrivateIp } from '../shared/net.js';

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

export interface MonitorInput {
  name: string;
  url: string;
  enabled: boolean;
  timeoutMs: number;
  degradedThresholdMs: number;
}

const DEFAULTS = { enabled: true, timeoutMs: 10_000, degradedThresholdMs: 2_000 };

/** Valida el cuerpo de creación/edición de un monitor. `partial` permite omitir campos (edición). */
export function parseMonitorInput(body: unknown, partial = false): Partial<MonitorInput> {
  if (!body || typeof body !== 'object') throw new HttpError(400, 'El cuerpo debe ser un objeto JSON');
  const b = body as Record<string, unknown>;
  const out: Partial<MonitorInput> = {};

  if (b.name !== undefined || !partial) {
    if (typeof b.name !== 'string' || !b.name.trim() || b.name.trim().length > 60) {
      throw new HttpError(400, 'name es obligatorio (1 a 60 caracteres)');
    }
    out.name = b.name.trim();
  }
  if (b.url !== undefined || !partial) {
    if (typeof b.url !== 'string') throw new HttpError(400, 'url es obligatoria');
    out.url = validateUrl(b.url);
  }
  if (b.enabled !== undefined || !partial) {
    out.enabled = b.enabled === undefined ? DEFAULTS.enabled : Boolean(b.enabled);
  }
  if (b.timeoutMs !== undefined || !partial) {
    out.timeoutMs = intInRange(b.timeoutMs ?? DEFAULTS.timeoutMs, 1_000, 15_000, 'timeoutMs');
  }
  if (b.degradedThresholdMs !== undefined || !partial) {
    out.degradedThresholdMs = intInRange(b.degradedThresholdMs ?? DEFAULTS.degradedThresholdMs, 100, 10_000, 'degradedThresholdMs');
  }
  return out;
}

function intInRange(v: unknown, min: number, max: number, field: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${field} debe ser un entero entre ${min} y ${max}`);
  return n;
}

/**
 * Solo http(s) a hosts públicos. Bloquea localhost, IPs privadas y de enlace local
 * para que el monitor no pueda usarse contra la red interna (SSRF).
 */
export function validateUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new HttpError(400, 'url no es una URL válida');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new HttpError(400, 'Solo se permiten URLs http o https');
  if (url.username || url.password) throw new HttpError(400, 'La URL no debe incluir credenciales');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    throw new HttpError(400, 'No se permiten hosts internos');
  }
  if (isIP(host) && isPrivateIp(host)) throw new HttpError(400, 'No se permiten direcciones IP privadas o internas');
  return url.toString();
}
