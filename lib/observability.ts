import { Duration, Stack } from 'aws-cdk-lib';
import type { IHttpApi } from 'aws-cdk-lib/aws-apigatewayv2';
import * as cw from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';

export interface ObservabilityProps {
  checkerFn: IFunction;
  diagnoseFn: IFunction;
  apiFn: IFunction;
  api: IHttpApi;
  table: ITable;
  alertsTopic: ITopic;
  siteUrl: string;
}

const NAMESPACE = 'Vigia';

/**
 * Alarmas y dashboard de CloudWatch.
 * Las alarmas avisan al mismo tema SNS que los incidentes (correo del administrador).
 */
export class Observability extends Construct {
  readonly dashboard: cw.Dashboard;

  constructor(scope: Construct, id: string, props: ObservabilityProps) {
    super(scope, id);
    const { checkerFn, diagnoseFn, apiFn, api, table, alertsTopic } = props;
    const { region, account } = Stack.of(this);

    // La política del tema (enforceSSL) reemplaza la predeterminada, así que CloudWatch
    // necesita permiso explícito para publicar. Se acota a las alarmas "Vigia-*" de esta
    // cuenta para evitar el problema del "confused deputy".
    alertsTopic.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'AllowCloudWatchAlarms',
        principals: [new iam.ServicePrincipal('cloudwatch.amazonaws.com')],
        actions: ['sns:Publish'],
        resources: [alertsTopic.topicArn],
        conditions: {
          StringEquals: { 'aws:SourceAccount': account },
          ArnLike: { 'aws:SourceArn': `arn:aws:cloudwatch:${region}:${account}:alarm:Vigia-*` },
        },
      }),
    );
    const notify = new cwActions.SnsAction(alertsTopic);
    const withActions = <T extends cw.Alarm>(alarm: T, okToo = false): T => {
      alarm.addAlarmAction(notify);
      if (okToo) alarm.addOkAction(notify);
      return alarm;
    };

    // ---------- Métricas propias (namespace Vigia, publicadas por Powertools) ----------
    const fleetLatency = new cw.Metric({
      namespace: NAMESPACE,
      metricName: 'FleetLatency',
      dimensionsMap: { service: 'checker' },
      statistic: cw.Stats.AVERAGE,
      period: Duration.minutes(5),
      label: 'Latencia promedio de todos los monitores',
    });
    const monitorsDown = new cw.Metric({
      namespace: NAMESPACE,
      metricName: 'MonitorsDown',
      dimensionsMap: { service: 'checker' },
      statistic: cw.Stats.MAXIMUM,
      period: Duration.minutes(1),
      label: 'Monitores caídos',
    });
    const diagnosis = (name: 'DiagnosisSucceeded' | 'DiagnosisFailed', label: string) =>
      new cw.Metric({
        namespace: NAMESPACE,
        metricName: name,
        dimensionsMap: { service: 'diagnose' },
        statistic: cw.Stats.SUM,
        period: Duration.minutes(5),
        label,
      });
    const diagnosisOk = diagnosis('DiagnosisSucceeded', 'Diagnósticos generados');
    const diagnosisFailed = diagnosis('DiagnosisFailed', 'Diagnósticos fallidos');

    // ---------- Alarmas ----------

    // ¿Quién vigila al vigía? Si el checker deja de ejecutarse no habría alertas de nada:
    // la ausencia de datos cuenta como falla (heartbeat).
    const heartbeat = withActions(
      new cw.Alarm(this, 'CheckerHeartbeat', {
        alarmName: 'Vigia-checker-sin-ejecutarse',
        alarmDescription: 'El checker de Vigía no se ha ejecutado en los últimos 3 minutos: los sitios no se están revisando.',
        metric: checkerFn.metricInvocations({ period: Duration.minutes(1), statistic: cw.Stats.SUM }),
        threshold: 1,
        comparisonOperator: cw.ComparisonOperator.LESS_THAN_THRESHOLD,
        evaluationPeriods: 3,
        datapointsToAlarm: 3,
        treatMissingData: cw.TreatMissingData.BREACHING,
      }),
      true,
    );

    // Latencia general fuera de su patrón normal: CloudWatch aprende la banda esperada
    // (mejora con hasta 2 semanas de datos) y solo alerta si se sale por arriba.
    const latencyAnomaly = withActions(
      new cw.AnomalyDetectionAlarm(this, 'FleetLatencyAnomaly', {
        alarmName: 'Vigia-latencia-anomala',
        alarmDescription: 'La latencia promedio de los sitios monitoreados está por encima de su rango normal aprendido.',
        metric: fleetLatency,
        stdDevs: 3,
        comparisonOperator: cw.ComparisonOperator.GREATER_THAN_UPPER_THRESHOLD,
        evaluationPeriods: 1,
        treatMissingData: cw.TreatMissingData.IGNORE,
      }),
      true,
    );

    // Errores no controlados en cualquiera de las tres Lambdas (una sola alarma con metric math).
    const lambdaErrors = withActions(
      new cw.MathExpression({
        expression: 'checker + diagnose + api',
        usingMetrics: {
          checker: checkerFn.metricErrors({ period: Duration.minutes(5) }),
          diagnose: diagnoseFn.metricErrors({ period: Duration.minutes(5) }),
          api: apiFn.metricErrors({ period: Duration.minutes(5) }),
        },
        period: Duration.minutes(5),
        label: 'Errores en Lambdas',
      }).createAlarm(this, 'LambdaErrors', {
        alarmName: 'Vigia-errores-en-lambdas',
        alarmDescription: 'Alguna Lambda de Vigía (checker, diagnose o api) terminó con error. Revisa sus logs en CloudWatch.',
        threshold: 1,
        comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        evaluationPeriods: 1,
        treatMissingData: cw.TreatMissingData.NOT_BREACHING,
      }),
    );

    // El diagnóstico con IA falló con todos los modelos (principal y de respaldo).
    const aiFailed = withActions(
      diagnosisFailed.createAlarm(this, 'DiagnosisFailedAlarm', {
        alarmName: 'Vigia-diagnostico-ia-fallido',
        alarmDescription: 'Ningún modelo de Amazon Bedrock pudo diagnosticar un incidente. Revisa los logs de la Lambda diagnose.',
        threshold: 1,
        comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        evaluationPeriods: 1,
        treatMissingData: cw.TreatMissingData.NOT_BREACHING,
      }),
    );

    // La API (página pública y panel) responde con errores de servidor.
    const api5xx = withActions(
      api.metricServerError({ period: Duration.minutes(5), statistic: cw.Stats.SUM }).createAlarm(this, 'Api5xx', {
        alarmName: 'Vigia-api-errores-5xx',
        alarmDescription: 'La API de Vigía respondió 5 o más errores 5xx en 5 minutos.',
        threshold: 5,
        comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        evaluationPeriods: 1,
        treatMissingData: cw.TreatMissingData.NOT_BREACHING,
      }),
    );

    // ---------- Dashboard ----------
    // SEARCH incluye solos los monitores que se agreguen desde el panel.
    const perMonitor = (metricName: string, stat: string) =>
      new cw.MathExpression({
        expression: `SEARCH('{${NAMESPACE},MonitorId,MonitorName,service} MetricName="${metricName}"', '${stat}', 300)`,
        label: "${PROP('Dim.MonitorName')}",
        period: Duration.minutes(5),
        searchRegion: region,
      });

    const bedrock = (metricName: string, stat: string) =>
      new cw.MathExpression({
        expression: `SEARCH('{AWS/Bedrock,ModelId} MetricName="${metricName}"', '${stat}', 300)`,
        label: "${PROP('Dim.ModelId')}",
        period: Duration.minutes(5),
        searchRegion: region,
      });

    const functions: [string, IFunction][] = [
      ['checker', checkerFn],
      ['diagnose', diagnoseFn],
      ['api', apiFn],
    ];
    const lambdaWidget = (title: string, metric: (fn: IFunction, label: string) => cw.IMetric) =>
      new cw.GraphWidget({ title, width: 8, height: 6, left: functions.map(([label, fn]) => metric(fn, label)) });

    this.dashboard = new cw.Dashboard(this, 'Dashboard', {
      dashboardName: 'Vigia',
      defaultInterval: Duration.hours(24),
      widgets: [
        [
          new cw.TextWidget({
            width: 12,
            height: 4,
            markdown: [
              '# Vigía · observabilidad',
              'Monitoreo serverless con diagnóstico de incidentes por IA (Amazon Bedrock).',
              '',
              `Página pública: [${props.siteUrl}](${props.siteUrl}) · Panel: [${props.siteUrl}/admin](${props.siteUrl}/admin)`,
            ].join('\n'),
          }),
          new cw.AlarmStatusWidget({
            title: 'Estado de las alarmas',
            width: 12,
            height: 4,
            alarms: [heartbeat, latencyAnomaly, lambdaErrors, aiFailed, api5xx],
          }),
        ],
        [
          new cw.GraphWidget({
            title: 'Disponibilidad por monitor (%)',
            width: 12,
            height: 6,
            left: [perMonitor('Availability', 'Average')],
            leftYAxis: { min: 0, max: 100, showUnits: false },
          }),
          new cw.GraphWidget({
            title: 'Latencia por monitor (ms)',
            width: 12,
            height: 6,
            left: [perMonitor('Latency', 'Average')],
            leftYAxis: { min: 0, showUnits: false },
          }),
        ],
        [
          new cw.GraphWidget({
            title: 'Latencia general y su banda de anomalías',
            width: 12,
            height: 6,
            left: [
              fleetLatency,
              new cw.MathExpression({
                expression: 'ANOMALY_DETECTION_BAND(fleet, 3)',
                usingMetrics: { fleet: fleetLatency },
                label: 'Rango esperado',
                period: Duration.minutes(5),
              }),
            ],
            leftYAxis: { min: 0, showUnits: false },
          }),
          new cw.GraphWidget({
            title: 'Monitores caídos y diagnósticos con IA',
            width: 12,
            height: 6,
            left: [monitorsDown],
            right: [diagnosisOk, diagnosisFailed],
            leftYAxis: { min: 0, showUnits: false },
            rightYAxis: { min: 0, showUnits: false },
          }),
        ],
        [
          new cw.GraphWidget({
            title: 'Amazon Bedrock · invocaciones por modelo',
            width: 8,
            height: 6,
            left: [bedrock('Invocations', 'Sum')],
          }),
          new cw.GraphWidget({
            title: 'Amazon Bedrock · latencia por modelo (ms)',
            width: 8,
            height: 6,
            left: [bedrock('InvocationLatency', 'Average')],
          }),
          new cw.GraphWidget({
            title: 'Amazon Bedrock · tokens de salida por modelo',
            width: 8,
            height: 6,
            left: [bedrock('OutputTokenCount', 'Sum')],
          }),
        ],
        [
          lambdaWidget('Lambda · invocaciones', (fn, label) => fn.metricInvocations({ period: Duration.minutes(5), label })),
          lambdaWidget('Lambda · errores', (fn, label) => fn.metricErrors({ period: Duration.minutes(5), label })),
          lambdaWidget('Lambda · duración p90 (ms)', (fn, label) =>
            fn.metricDuration({ period: Duration.minutes(5), statistic: cw.Stats.p(90), label }),
          ),
        ],
        [
          new cw.GraphWidget({
            title: 'API Gateway · peticiones y errores',
            width: 12,
            height: 6,
            left: [api.metricCount({ period: Duration.minutes(5), label: 'Peticiones' })],
            right: [
              api.metricClientError({ period: Duration.minutes(5), label: '4xx' }),
              api.metricServerError({ period: Duration.minutes(5), label: '5xx' }),
            ],
          }),
          new cw.GraphWidget({
            title: 'DynamoDB · capacidad consumida',
            width: 12,
            height: 6,
            left: [
              table.metricConsumedReadCapacityUnits({ period: Duration.minutes(5), statistic: cw.Stats.SUM, label: 'Lectura (RCU)' }),
              table.metricConsumedWriteCapacityUnits({ period: Duration.minutes(5), statistic: cw.Stats.SUM, label: 'Escritura (WCU)' }),
            ],
          }),
        ],
      ],
    });
  }
}
