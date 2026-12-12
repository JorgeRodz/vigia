import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CfnOutput, Duration, Fn, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import { CorsHttpMethod, HttpApi, HttpMethod, type IHttpRouteAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import { Schedule, ScheduleExpression } from 'aws-cdk-lib/aws-scheduler';
import { LambdaInvoke } from 'aws-cdk-lib/aws-scheduler-targets';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as subs from 'aws-cdk-lib/aws-sns-subscriptions';
import type { Construct } from 'constructs';
import { Observability } from './observability.js';

export interface VigiaStackProps extends StackProps {
  /** Correo que recibe las alertas (requiere confirmar la suscripción). */
  readonly alertEmail?: string;
  /** Correo del administrador; Cognito le envía una contraseña temporal. */
  readonly adminEmail?: string;
  /** Modelo principal de Bedrock para el diagnóstico. */
  readonly modelId: string;
  /** Modelo de respaldo si el principal falla. */
  readonly fallbackModelId: string;
}

const ROOT = join(__dirname, '..');

export class VigiaStack extends Stack {
  constructor(scope: Construct, id: string, props: VigiaStackProps) {
    super(scope, id, props);

    // ---------------- Datos ----------------
    // Una sola tabla (single-table design). Ver services/shared/types.ts.
    const table = new dynamodb.Table(this, 'Table', {
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl',
      // Proyecto de hackathon: se borra con el stack. En producción usar RETAIN + PITR.
      removalPolicy: RemovalPolicy.DESTROY,
    });
    table.addGlobalSecondaryIndex({
      indexName: 'gsi1',
      partitionKey: { name: 'gsi1pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'gsi1sk', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    // ---------------- Alertas ----------------
    const alertsTopic = new sns.Topic(this, 'AlertsTopic', {
      displayName: 'Vigia - alertas',
      enforceSSL: true,
    });
    if (props.alertEmail) alertsTopic.addSubscription(new subs.EmailSubscription(props.alertEmail));

    // ---------------- Sitio web (S3 + CloudFront) ----------------
    const siteBucket = new s3.Bucket(this, 'SiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // ---------------- Lambdas ----------------
    const fn = (name: string, entry: string, opts: { timeout: Duration; environment?: Record<string, string> }) =>
      new NodejsFunction(this, `${name}Function`, {
        entry: join(ROOT, entry),
        handler: 'handler',
        runtime: lambda.Runtime.NODEJS_24_X,
        architecture: lambda.Architecture.ARM_64,
        memorySize: 256,
        timeout: opts.timeout,
        logGroup: new logs.LogGroup(this, `${name}Logs`, {
          retention: logs.RetentionDays.ONE_WEEK,
          removalPolicy: RemovalPolicy.DESTROY,
        }),
        environment: {
          TABLE_NAME: table.tableName,
          POWERTOOLS_SERVICE_NAME: name.toLowerCase(),
          POWERTOOLS_LOG_LEVEL: 'INFO',
          NODE_OPTIONS: '--enable-source-maps',
          ...opts.environment,
        },
        bundling: {
          minify: true,
          sourceMap: true,
          target: 'node24',
          format: OutputFormat.CJS,
          // El SDK v3 ya viene en el runtime de Lambda: no lo empaquetamos.
          externalModules: ['@aws-sdk/*'],
        },
      });

    const diagnoseFn = fn('Diagnose', 'services/diagnose/handler.ts', {
      timeout: Duration.seconds(60),
      environment: {
        ALERTS_TOPIC_ARN: alertsTopic.topicArn,
        MODEL_ID: props.modelId,
        FALLBACK_MODEL_ID: props.fallbackModelId,
      },
    });

    const checkerFn = fn('Checker', 'services/checker/handler.ts', {
      timeout: Duration.seconds(60),
      environment: { DIAGNOSE_FUNCTION_NAME: diagnoseFn.functionName },
    });

    const apiFn = fn('Api', 'services/api/handler.ts', {
      // El sitio de demostración en modo "lento" tarda 3.5 s.
      timeout: Duration.seconds(10),
      environment: { DIAGNOSE_FUNCTION_NAME: diagnoseFn.functionName },
    });

    // Permisos mínimos con grant*().
    table.grantReadWriteData(checkerFn);
    table.grantReadWriteData(diagnoseFn);
    table.grantReadWriteData(apiFn);
    diagnoseFn.grantInvoke(checkerFn);
    diagnoseFn.grantInvoke(apiFn);
    alertsTopic.grantPublish(diagnoseFn);
    diagnoseFn.addToRolePolicy(this.bedrockInvokePolicy([props.modelId, props.fallbackModelId]));

    // ---------------- Revisión cada minuto ----------------
    new Schedule(this, 'CheckerSchedule', {
      description: 'Vigia: revisa todos los monitores cada minuto',
      schedule: ScheduleExpression.rate(Duration.minutes(1)),
      target: new LambdaInvoke(checkerFn, {
        // Una revisión vieja no sirve: sin reintentos, la siguiente llega en un minuto.
        retryAttempts: 0,
        maxEventAge: Duration.minutes(1),
      }),
    });

    // ---------------- Autenticación (solo administrador) ----------------
    const userPool = new cognito.UserPool(this, 'UserPool', {
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      autoVerify: { email: true },
      passwordPolicy: { minLength: 10, requireDigits: true, requireLowercase: true, requireUppercase: true, requireSymbols: false },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const userPoolClient = userPool.addClient('WebClient', {
      authFlows: { userSrp: true },
      generateSecret: false,
      preventUserExistenceErrors: true,
      accessTokenValidity: Duration.hours(1),
      idTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(7),
    });
    if (props.adminEmail) {
      new cognito.CfnUserPoolUser(this, 'AdminUser', {
        userPoolId: userPool.userPoolId,
        username: props.adminEmail,
        userAttributes: [
          { name: 'email', value: props.adminEmail },
          { name: 'email_verified', value: 'true' },
        ],
        desiredDeliveryMediums: ['EMAIL'],
      });
    }

    // ---------------- API (API Gateway HTTP API) ----------------
    const api = new HttpApi(this, 'HttpApi', {
      description: 'Vigia API',
      createDefaultStage: false,
      // Solo para desarrollo local; en producción la API se sirve desde el mismo dominio vía CloudFront.
      corsPreflight: {
        allowOrigins: ['http://localhost:5173'],
        allowMethods: [CorsHttpMethod.ANY],
        allowHeaders: ['authorization', 'content-type'],
      },
    });
    api.addStage('DefaultStage', {
      stageName: '$default',
      autoDeploy: true,
      // Protege los créditos ante abuso de la API pública.
      throttle: { rateLimit: 20, burstLimit: 40 },
    });

    const integration = new HttpLambdaIntegration('ApiIntegration', apiFn);
    const authorizer = new HttpUserPoolAuthorizer('AdminAuthorizer', userPool, { userPoolClients: [userPoolClient] });
    const addRoute = (method: HttpMethod, path: string, auth?: IHttpRouteAuthorizer) =>
      api.addRoutes({ path, methods: [method], integration, authorizer: auth });

    addRoute(HttpMethod.GET, '/api/status');
    addRoute(HttpMethod.GET, '/api/monitors/{id}/checks');
    addRoute(HttpMethod.GET, '/api/incidents');
    addRoute(HttpMethod.GET, '/api/demo/target');
    addRoute(HttpMethod.GET, '/api/admin/monitors', authorizer);
    addRoute(HttpMethod.POST, '/api/admin/monitors', authorizer);
    addRoute(HttpMethod.PUT, '/api/admin/monitors/{id}', authorizer);
    addRoute(HttpMethod.DELETE, '/api/admin/monitors/{id}', authorizer);
    addRoute(HttpMethod.GET, '/api/admin/incidents', authorizer);
    addRoute(HttpMethod.POST, '/api/admin/incidents/{id}/diagnose', authorizer);
    addRoute(HttpMethod.GET, '/api/admin/demo', authorizer);
    addRoute(HttpMethod.PUT, '/api/admin/demo', authorizer);

    // ---------------- CloudFront: un solo dominio para la web y la API ----------------
    const spaRewrite = new cloudfront.Function(this, 'SpaRewrite', {
      comment: 'Sirve index.html para rutas de la app como /admin',
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(
        `function handler(event) {
  var req = event.request;
  if (req.uri.indexOf('.') === -1) { req.uri = '/index.html'; }
  return req;
}`,
      ),
    });

    // Para que CloudFront reenvíe el header Authorization a la API hay que incluirlo
    // en la política de caché; con TTL 0 y "no-store" en las respuestas, nada se cachea.
    const apiCachePolicy = new cloudfront.CachePolicy(this, 'ApiCachePolicy', {
      comment: 'Vigia API: sin cache, reenvia Authorization',
      minTtl: Duration.seconds(0),
      defaultTtl: Duration.seconds(0),
      maxTtl: Duration.seconds(1),
      headerBehavior: cloudfront.CacheHeaderBehavior.allowList('Authorization'),
      queryStringBehavior: cloudfront.CacheQueryStringBehavior.all(),
      cookieBehavior: cloudfront.CacheCookieBehavior.none(),
    });

    const apiDomain = Fn.select(2, Fn.split('/', api.apiEndpoint));

    // Headers de seguridad del sitio: los mismos de la política administrada SECURITY_HEADERS
    // más una Content-Security-Policy estricta. connect-src solo permite la API propia y
    // Cognito: aunque un script inyectado leyera un token, no podría enviarlo a otro dominio.
    const contentSecurityPolicy = [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data:",
      "font-src 'self'",
      `connect-src 'self' https://cognito-idp.${this.region}.amazonaws.com`,
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join('; ');
    const siteHeaders = new cloudfront.ResponseHeadersPolicy(this, 'SiteHeaders', {
      comment: 'Vigia: CSP y headers de seguridad',
      securityHeadersBehavior: {
        contentSecurityPolicy: { contentSecurityPolicy, override: true },
        strictTransportSecurity: { accessControlMaxAge: Duration.days(365), includeSubdomains: false, override: true },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: { referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN, override: true },
        xssProtection: { protection: true, modeBlock: true, override: true },
      },
      customHeadersBehavior: {
        customHeaders: [{ header: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()', override: true }],
      },
    });

    const distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: 'Vigia status page',
      defaultRootObject: 'index.html',
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: siteHeaders,
        functionAssociations: [{ function: spaRewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
      },
      additionalBehaviors: {
        '/api/*': {
          origin: new origins.HttpOrigin(apiDomain, { protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: apiCachePolicy,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        },
      },
    });

    const siteUrl = `https://${distribution.distributionDomainName}`;
    diagnoseFn.addEnvironment('STATUS_PAGE_URL', siteUrl);

    // ---------------- Publicación del frontend ----------------
    // Si el frontend aún no se compila (web/dist), se publica una página temporal.
    const webDist = join(ROOT, 'web', 'dist');
    const siteSource = existsSync(join(webDist, 'index.html'))
      ? s3deploy.Source.asset(webDist)
      : s3deploy.Source.data(
          'index.html',
          '<!doctype html><html lang="es"><meta charset="utf-8"><title>Vigía</title>' +
            '<body style="font-family:system-ui;padding:3rem"><h1>Vigía</h1>' +
            '<p>Backend desplegado. El frontend se publicará pronto. Estado en <a href="/api/status">/api/status</a>.</p></body></html>',
        );

    new s3deploy.BucketDeployment(this, 'DeploySite', {
      destinationBucket: siteBucket,
      sources: [
        siteSource,
        // Configuración pública que el frontend lee al iniciar (no contiene secretos).
        s3deploy.Source.jsonData('config.json', {
          region: this.region,
          userPoolId: userPool.userPoolId,
          userPoolClientId: userPoolClient.userPoolClientId,
        }),
      ],
      distribution,
      distributionPaths: ['/*'],
      memoryLimit: 256,
    });

    // ---------------- Observabilidad ----------------
    const observability = new Observability(this, 'Observability', {
      checkerFn,
      diagnoseFn,
      apiFn,
      api,
      table,
      alertsTopic,
      siteUrl,
    });

    // ---------------- Salidas ----------------
    new CfnOutput(this, 'SiteUrl', { value: siteUrl, description: 'Página de estado pública' });
    new CfnOutput(this, 'DemoTargetUrl', { value: `${siteUrl}/api/demo/target`, description: 'Sitio de demostración' });
    new CfnOutput(this, 'ApiEndpoint', { value: api.apiEndpoint, description: 'API directa (desarrollo local)' });
    new CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new CfnOutput(this, 'UserPoolClientId', { value: userPoolClient.userPoolClientId });
    new CfnOutput(this, 'TableName', { value: table.tableName });
    new CfnOutput(this, 'AlertsTopicArn', { value: alertsTopic.topicArn });
    new CfnOutput(this, 'DashboardUrl', {
      value: `https://${this.region}.console.aws.amazon.com/cloudwatch/home?region=${this.region}#dashboards/dashboard/${observability.dashboard.dashboardName}`,
      description: 'Dashboard de CloudWatch',
    });
  }

  /**
   * Permiso mínimo para invocar solo los modelos configurados.
   * Un perfil de inferencia (prefijo us./global.) necesita el ARN del perfil y el
   * del modelo base en cualquier Región a la que el perfil enrute.
   */
  private bedrockInvokePolicy(modelIds: string[]): iam.PolicyStatement {
    const resources = modelIds.flatMap((id) => {
      const profile = /^(us|global|eu|apac)\.(.+)$/.exec(id);
      if (!profile) return [`arn:aws:bedrock:${this.region}::foundation-model/${id}`];
      return [
        `arn:aws:bedrock:${this.region}:${this.account}:inference-profile/${id}`,
        `arn:aws:bedrock:*::foundation-model/${profile[2]}`,
      ];
    });
    return new iam.PolicyStatement({ actions: ['bedrock:InvokeModel'], resources });
  }
}
