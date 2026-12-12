#!/usr/bin/env node
import { App, Tags } from 'aws-cdk-lib';
import { VigiaStack } from '../lib/vigia-stack.js';

const app = new App();

/**
 * Parámetros de despliegue (no se guardan en el repositorio):
 *   npx cdk deploy -c alertEmail=tu@correo.com -c adminEmail=tu@correo.com
 * Opcionales: -c modelId=... -c fallbackModelId=...
 */
const ctx = (key: string): string | undefined => app.node.tryGetContext(key) as string | undefined;

const stack = new VigiaStack(app, 'Vigia', {
  // Todos los recursos regionales van en la Región del proyecto.
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'us-east-2' },
  description: 'Vigia - status page serverless con diagnostico de incidentes por IA',
  alertEmail: ctx('alertEmail'),
  adminEmail: ctx('adminEmail'),
  modelId: ctx('modelId') ?? 'us.anthropic.claude-haiku-4-5-20251001-v1:0',
  fallbackModelId: ctx('fallbackModelId') ?? 'amazon.nova-lite-v1:0',
});

Tags.of(stack).add('Project', 'vigia');
Tags.of(stack).add('Event', 'hackathon-aws-desde-cero-2026');
