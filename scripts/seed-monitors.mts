/**
 * Carga los monitores de ejemplo para la demo directamente en DynamoDB.
 * Es idempotente: si ya existe un monitor con la misma URL, no lo duplica.
 *
 * Uso:
 *   TABLE_NAME=<tabla> SITE_URL=https://<cloudfront> AWS_PROFILE=<perfil> AWS_REGION=us-east-2 \
 *     npx tsx scripts/seed-monitors.mts
 */
import { randomUUID } from 'node:crypto';
import { listMonitors, putMonitor } from '../services/shared/db.js';
import type { Monitor } from '../services/shared/types.js';

const siteUrl = process.env.SITE_URL?.replace(/\/$/, '');
if (!siteUrl) throw new Error('Falta SITE_URL (la URL de CloudFront, salida SiteUrl del stack)');

const seeds: Pick<Monitor, 'name' | 'url' | 'enabled'>[] = [
  { name: 'GitHub', url: 'https://github.com/', enabled: true },
  { name: 'AWS', url: 'https://aws.amazon.com/', enabled: true },
  { name: 'Wikipedia', url: 'https://www.wikipedia.org/', enabled: true },
  // Sitio de demostración: se cambia a "lento" o "error" desde el panel para provocar incidentes.
  { name: 'Tienda Demo', url: `${siteUrl}/api/demo/target`, enabled: true },
  // Caso real de certificado TLS vencido; desactivado para no dejar la página en rojo permanente.
  { name: 'Portal con SSL vencido', url: 'https://expired.badssl.com/', enabled: false },
];

const existing = await listMonitors();
for (const seed of seeds) {
  if (existing.some((m) => m.url === seed.url)) {
    console.log(`= ya existe: ${seed.name}`);
    continue;
  }
  await putMonitor({
    id: randomUUID().slice(0, 8),
    ...seed,
    timeoutMs: 10_000,
    degradedThresholdMs: 2_000,
    status: 'PENDING',
    createdAt: new Date().toISOString(),
  });
  console.log(`+ creado: ${seed.name} (${seed.enabled ? 'activo' : 'desactivado'})`);
}
