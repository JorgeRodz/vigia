import { Logger } from '@aws-lambda-powertools/logger';
import { Metrics } from '@aws-lambda-powertools/metrics';

/**
 * Instancias compartidas de Powertools for AWS Lambda.
 * El nombre del servicio llega por la variable POWERTOOLS_SERVICE_NAME
 * que define cada Lambda en la infraestructura (checker, diagnose, api).
 */
export const logger = new Logger();

export const metrics = new Metrics({ namespace: 'Vigia' });
