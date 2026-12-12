import { lookup } from 'node:dns/promises';
import { connect, type PeerCertificate } from 'node:tls';
import { isPrivateIp } from '../shared/net.js';
import type { CheckStatus, Monitor, ProbeResult } from '../shared/types.js';

const BODY_SNIPPET_BYTES = 1_500;
const TLS_TIMEOUT_MS = 5_000;
const RETRY_DELAY_MS = 1_500;
const INTERESTING_HEADERS = ['server', 'content-type', 'retry-after', 'via', 'x-cache', 'cf-ray', 'x-amz-cf-pop'];

/**
 * Revisa un monitor. Si la primera revisión falla, reintenta una vez:
 * así un error momentáneo de red no dispara una alerta falsa.
 */
export async function probe(monitor: Monitor): Promise<ProbeResult> {
  const first = await probeOnce(monitor);
  if (first.status !== 'DOWN') return first;
  await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
  return probeOnce(monitor);
}

async function probeOnce(monitor: Monitor): Promise<ProbeResult> {
  const url = new URL(monitor.url);
  const at = new Date().toISOString();
  const result: ProbeResult = { at, status: 'DOWN' };

  // 1) DNS: si el nombre no resuelve, no tiene caso seguir.
  const dnsStart = performance.now();
  try {
    const { address } = await lookup(url.hostname);
    result.dnsMs = Math.round(performance.now() - dnsStart);
    result.resolvedIp = address;
  } catch (err) {
    return { ...result, ...describeError(err), dnsMs: Math.round(performance.now() - dnsStart) };
  }
  // Un dominio público que resuelve a una IP interna (DNS rebinding) no se revisa.
  if (result.resolvedIp && isPrivateIp(result.resolvedIp)) {
    return { ...result, errorCode: 'PRIVATE_IP_BLOCKED', errorMessage: 'El dominio resuelve a una IP interna; no se revisa por seguridad' };
  }

  // 2) HTTP y certificado TLS en paralelo.
  const [http, tls] = await Promise.all([
    httpCheck(url, monitor.timeoutMs),
    url.protocol === 'https:' ? tlsCheck(url) : Promise.resolve(undefined),
  ]);
  Object.assign(result, http);
  if (tls) {
    result.tlsDaysLeft = tls.daysLeft;
    result.tlsIssuer = tls.issuer;
  }

  result.status = classify(result, monitor);
  return result;
}

function classify(r: ProbeResult, monitor: Monitor): CheckStatus {
  if (r.errorCode || r.httpStatus === undefined) return 'DOWN';
  if (r.httpStatus >= 400) return 'DOWN';
  if (r.tlsDaysLeft !== undefined && r.tlsDaysLeft < 0) return 'DOWN';
  if ((r.latencyMs ?? 0) > monitor.degradedThresholdMs) return 'DEGRADED';
  return 'UP';
}

async function httpCheck(url: URL, timeoutMs: number): Promise<Partial<ProbeResult>> {
  const start = performance.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'user-agent': 'Vigia-Monitor/1.0 (+status page)', accept: '*/*' },
    });
    // Latencia hasta recibir los encabezados (lo que "siente" el usuario).
    const latencyMs = Math.round(performance.now() - start);
    const responseHeaders: Record<string, string> = {};
    for (const h of INTERESTING_HEADERS) {
      const v = res.headers.get(h);
      if (v) responseHeaders[h] = v.slice(0, 200);
    }
    const bodySnippet = await readSnippet(res);
    return { httpStatus: res.status, latencyMs, responseHeaders, bodySnippet };
  } catch (err) {
    return { latencyMs: Math.round(performance.now() - start), ...describeError(err) };
  }
}

async function readSnippet(res: Response): Promise<string | undefined> {
  if (!res.body) return undefined;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < BODY_SNIPPET_BYTES) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      size += value.byteLength;
    }
  } catch {
    // Un cuerpo cortado a la mitad no invalida la revisión.
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const text = Buffer.concat(chunks).toString('utf8').slice(0, BODY_SNIPPET_BYTES);
  return text.replace(/\s+/g, ' ').trim() || undefined;
}

function tlsCheck(url: URL): Promise<{ daysLeft: number; issuer?: string } | undefined> {
  return new Promise((resolve) => {
    const socket = connect({
      host: url.hostname,
      port: Number(url.port || 443),
      servername: url.hostname,
      // Queremos leer el certificado aunque sea inválido o esté vencido.
      rejectUnauthorized: false,
      timeout: TLS_TIMEOUT_MS,
    });
    const done = (value: { daysLeft: number; issuer?: string } | undefined) => {
      socket.destroy();
      resolve(value);
    };
    socket.once('secureConnect', () => {
      const cert: PeerCertificate = socket.getPeerCertificate();
      if (!cert?.valid_to) return done(undefined);
      const daysLeft = Math.floor((new Date(cert.valid_to).getTime() - Date.now()) / 86_400_000);
      const issuer = typeof cert.issuer?.O === 'string' ? cert.issuer.O : undefined;
      done({ daysLeft, issuer });
    });
    socket.once('timeout', () => done(undefined));
    socket.once('error', () => done(undefined));
  });
}

/** Traduce errores de red de Node/undici a un código y mensaje legibles. */
function describeError(err: unknown): Pick<ProbeResult, 'errorCode' | 'errorMessage'> {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      return { errorCode: 'TIMEOUT', errorMessage: 'El servidor no respondió dentro del tiempo límite' };
    }
    const cause = (err as Error & { cause?: { code?: string; message?: string } }).cause;
    const code = cause?.code ?? (err as Error & { code?: string }).code ?? err.name;
    return { errorCode: String(code), errorMessage: (cause?.message ?? err.message).slice(0, 300) };
  }
  return { errorCode: 'UNKNOWN', errorMessage: String(err).slice(0, 300) };
}
