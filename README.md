# Vigía

**La página de estado de tu equipo, con diagnóstico de incidentes por IA.**

Vigía revisa tus sitios y APIs cada minuto. Cuando algo se cae o se pone lento, abre un incidente, le pide a un modelo de IA en **Amazon Bedrock** que analice la evidencia técnica y te manda por correo qué pasa, la causa probable y qué revisar. Todo es serverless sobre AWS y se despliega con un solo comando de CDK.

> Proyecto para el **Hackathon AWS desde Cero 2026** de Código Facilito.

| | |
|---|---|
| **Demo en vivo** | https://d19qjqrucrzb94.cloudfront.net |
| **Video** | _(pendiente)_ |
| **Región** | `us-east-2` (Ohio) |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/pagina-publica-dark.png">
  <img alt="Página pública de Vigía con cuatro servicios operativos y dos incidentes diagnosticados por IA" src="docs/img/pagina-publica-light.png" width="720">
</picture>

---

## El problema

Cuando un sitio falla, lo primero que llega es una alerta del tipo _"HTTP 503"_ o _"ECONNREFUSED"_. Alguien tiene que interpretar ese código, revisar el historial, el certificado y la latencia, y decidir por dónde empezar. Mientras tanto, los usuarios no saben si el problema es suyo o del servicio.

Vigía resuelve las dos partes:

- **Para los usuarios:** una página pública que dice en lenguaje claro qué funciona y qué no.
- **Para el equipo:** cada incidente llega ya con un primer diagnóstico, una severidad y acciones concretas para empezar a investigar.

## Qué hace

- **Monitoreo cada minuto** de cada sitio: código HTTP, latencia, tiempo de DNS y días que le quedan al certificado TLS.
- **Tres estados:** operativo, degradado (más lento que su umbral) y caído.
- **Incidentes automáticos:** se abren al detectar un problema, escalan de "degradado" a "caído" y se cierran solos cuando el sitio se recupera.
- **Diagnóstico con IA:** Bedrock recibe la evidencia y el historial reciente y devuelve un diagnóstico estructurado: resumen, causa probable, severidad, nivel de confianza y hasta 4 acciones.
- **Alertas por correo** (Amazon SNS) al abrir, escalar y resolver cada incidente.
- **Página pública** con disponibilidad de 30 días, gráfica de latencia de 24 h e historial de incidentes. Funciona en modo claro y oscuro.
- **Panel de administración** con inicio de sesión (Amazon Cognito) para agregar, editar, pausar y borrar monitores, volver a pedir un diagnóstico y ver la evidencia técnica completa.
- **Tienda Demo:** un sitio de prueba que se puede poner lento o con error desde el panel para provocar un incidente real en vivo.
- **Observabilidad:** métricas propias, alarmas y un dashboard en Amazon CloudWatch.

## Cómo funciona un incidente

1. **EventBridge Scheduler** ejecuta la Lambda `checker` cada minuto.
2. `checker` revisa todos los monitores en paralelo y guarda cada resultado en **DynamoDB**.
3. Si un sitio pasa a degradado o caído, `checker` abre un incidente e invoca a la Lambda `diagnose` de forma asíncrona, así la revisión del siguiente minuto no espera a la IA.
4. `diagnose` llama a **Amazon Bedrock** con la API Converse. El modelo responde a través de una herramienta obligatoria (_forced tool use_), así que la respuesta siempre es un JSON válido con el formato esperado.
5. El diagnóstico se guarda en el incidente y **SNS** manda el correo.
6. Cuando el sitio vuelve a responder bien, el incidente se cierra y llega el correo de resolución.

En la demo, todo el ciclo tarda entre 1 y 2 minutos desde que la Tienda Demo empieza a fallar hasta que llega el correo con el diagnóstico.

## Arquitectura

```mermaid
flowchart LR
  subgraph Personas
    V([Visitante])
    A([Administrador])
  end

  V -->|HTTPS| CF
  A -->|HTTPS| CF
  A -->|Login SRP| COG[Amazon Cognito<br/>User Pool]

  CF[Amazon CloudFront<br/>CSP y headers de seguridad]
  CF -->|OAC| S3[(Amazon S3<br/>React SPA)]
  CF -->|/api/*| APIGW[API Gateway<br/>HTTP API]
  APIGW -.->|JWT en /api/admin/*| COG
  APIGW --> API[Lambda<br/>api]

  EB[EventBridge Scheduler<br/>cada minuto] --> CHK[Lambda<br/>checker]
  CHK -->|HTTP · DNS · TLS| SITES([Sitios monitoreados])

  CHK --> DDB[(Amazon DynamoDB<br/>tabla única)]
  API --> DDB

  CHK -->|invocación asíncrona| DIAG[Lambda<br/>diagnose]
  API -->|volver a diagnosticar| DIAG
  DIAG -->|Converse + tool use| BR[Amazon Bedrock<br/>Claude Haiku 4.5<br/>respaldo: Nova Lite]
  DIAG --> DDB
  DIAG --> SNS[Amazon SNS<br/>correo]

  CHK -.->|métricas EMF| CW[Amazon CloudWatch<br/>alarmas y dashboard]
  CW -->|alarmas| SNS
```

### Servicios de AWS y para qué se usa cada uno

| Servicio | Uso en Vigía |
|---|---|
| **AWS Lambda** (Node.js 24, ARM64) | Tres funciones: `checker` (revisa los sitios), `diagnose` (IA y correos) y `api` (API pública y de administración). |
| **Amazon EventBridge Scheduler** | Ejecuta `checker` cada minuto. |
| **Amazon DynamoDB** | Tabla única con un índice secundario: monitores, revisiones (TTL de 7 días), resúmenes diarios (TTL de 90 días) e incidentes. Modo bajo demanda. |
| **Amazon Bedrock** | Diagnóstico de incidentes con la API Converse y salida estructurada por herramienta obligatoria. Modelo principal: Claude Haiku 4.5 (perfil de inferencia `us.`); respaldo automático: Amazon Nova Lite. |
| **Amazon SNS** | Correos de incidente abierto, escalado y resuelto, y notificaciones de las alarmas. Solo acepta publicaciones por TLS. |
| **Amazon API Gateway** (HTTP API) | Rutas públicas de solo lectura y rutas `/api/admin/*` protegidas con un autorizador JWT de Cognito. |
| **Amazon Cognito** | Inicio de sesión del administrador. Registro público desactivado, flujo SRP, tokens de 1 hora. |
| **Amazon S3** | Archivos del frontend. El bucket es privado y solo CloudFront puede leerlo (Origin Access Control). |
| **Amazon CloudFront** | Sirve el sitio y la API desde el mismo dominio (sin CORS). Agrega la Content-Security-Policy y los headers de seguridad. Una CloudFront Function resuelve las rutas de la SPA. |
| **Amazon CloudWatch** | Métricas propias con Powertools (EMF), 5 alarmas (incluida una de detección de anomalías) y un dashboard. Logs con retención de 7 días. |
| **AWS CDK** (TypeScript) | Toda la infraestructura como código, en un solo stack. |

## IA con Amazon Bedrock

- **Salida estructurada garantizada:** el modelo solo puede responder llamando a la herramienta `registrar_diagnostico`, cuyo esquema JSON define resumen, causa probable, severidad (`baja` a `critica`), confianza y sugerencias. La respuesta se valida antes de guardarse.
- **Respaldo entre modelos:** si el modelo principal falla (por ejemplo, por falta de acceso o por throttling), `diagnose` prueba automáticamente con el siguiente. Si ninguno responde, el incidente queda marcado y una alarma avisa.
- **Contexto útil:** además de la revisión que abrió el incidente, el modelo recibe el historial reciente del monitor y su umbral de latencia, para que pueda distinguir una caída puntual de una tendencia.
- **Protección contra inyección de prompts:** el texto que devuelve el sitio monitoreado se envía dentro de una etiqueta delimitada, y el prompt de sistema indica tratarlo solo como dato y nunca seguir instrucciones que aparezcan ahí.
- **Costos acotados:** `maxTokens` fijo, reintentos adaptativos y una sola llamada por incidente (más las que pida el administrador).

## Seguridad

- **Mínimo privilegio en IAM:** cada Lambda tiene solo los permisos que usa (por ejemplo, `diagnose` solo puede invocar los modelos configurados y publicar en su tema de SNS).
- **API de administración protegida** con el autorizador JWT de API Gateway. El frontend envía el access token de Cognito y lo guarda en `sessionStorage`, que se borra al cerrar la pestaña.
- **Content-Security-Policy estricta:** scripts y estilos solo del propio sitio, y conexiones solo a la API propia y a Cognito. Aunque se inyectara un script, no podría enviar el token a otro dominio. También incluye HSTS, `X-Frame-Options: DENY`, `nosniff` y `Permissions-Policy`.
- **Protección contra SSRF:** no se aceptan monitores con IPs privadas o internas, y `checker` vuelve a validar la IP resuelta por DNS antes de conectarse.
- **Evidencia técnica solo para administradores:** la API pública devuelve un resumen del incidente; la IP, los headers y el texto de respuesta del sitio solo se ven en el panel.
- **Sin secretos en el repositorio:** los correos se pasan como parámetros al desplegar.

## Observabilidad

| Alarma | Se activa cuando |
|---|---|
| `Vigia-checker-sin-ejecutarse` | `checker` no corre durante 3 minutos seguidos (la falta de datos cuenta como falla). |
| `Vigia-latencia-anomala` | La latencia promedio de todos los sitios sale de la banda esperada (detección de anomalías). |
| `Vigia-errores-en-lambdas` | Cualquiera de las tres Lambdas registra un error en 5 minutos. |
| `Vigia-diagnostico-ia-fallido` | Bedrock no pudo generar un diagnóstico. |
| `Vigia-api-errores-5xx` | La API responde 5 o más errores 5xx en 5 minutos. |

El dashboard **Vigia** muestra la disponibilidad y la latencia por monitor (con expresiones `SEARCH`, así los monitores nuevos aparecen solos), la banda de anomalías, las invocaciones y la latencia de Bedrock por modelo, y las métricas de Lambda, API Gateway y DynamoDB.

## Costo estimado

Con 4 monitores revisados cada minuto, el costo estimado es de **menos de 2 USD al mes**, a precios públicos de `us-east-2`:

| Servicio | Estimado mensual |
|---|---|
| DynamoDB (~520 mil escrituras) | ~0.40 USD |
| CloudWatch (métricas propias por encima de las 10 gratuitas) | ~0.60 USD |
| Bedrock (un diagnóstico cuesta menos de 1 centavo) | centavos |
| Lambda, EventBridge Scheduler, API Gateway, S3, CloudFront, Cognito, SNS | dentro de la capa gratuita |

Es una estimación: el costo real depende del número de monitores, de incidentes y de visitas. En el proyecto del hackathon lo cubren los créditos del plan gratuito.

## Estructura del repositorio

```
vigia/
├── bin/vigia.ts              # Entrada de CDK y parámetros de despliegue
├── lib/
│   ├── vigia-stack.ts        # Infraestructura completa
│   └── observability.ts      # Alarmas y dashboard de CloudWatch
├── services/
│   ├── checker/              # Revisión de sitios (HTTP, DNS, TLS) e incidentes
│   ├── diagnose/             # Diagnóstico con Bedrock y correos con SNS
│   ├── api/                  # API pública y de administración
│   └── shared/               # Acceso a DynamoDB, tipos, Powertools y validación de red
├── scripts/seed-monitors.mts # Carga los monitores de la demo
├── web/                      # Frontend en React + Vite
│   └── src/
│       ├── components/       # Tarjetas, barras de disponibilidad, gráfica de latencia
│       └── admin/            # Panel con inicio de sesión de Cognito
└── docs/img/                 # Capturas para este README
```

## Cómo desplegarlo

### Requisitos

- Node.js 22 o superior y npm.
- AWS CLI v2 con credenciales de tu cuenta (por ejemplo, `aws login`).
- Acceso a los modelos en Amazon Bedrock. Claude requiere llenar una vez el formulario de caso de uso de Anthropic en la consola de Bedrock; si no lo tienes, Vigía usa Nova Lite automáticamente.

### Pasos

1. Instala las dependencias del backend y del frontend:

   ```bash
   npm ci && npm ci --prefix web
   ```

2. Prepara la cuenta para CDK (solo la primera vez por cuenta y región):

   ```bash
   npx cdk bootstrap --profile <tu-perfil>
   ```

3. Compila el frontend:

   ```bash
   npm run web:build
   ```

4. Despliega el stack. `alertEmail` recibe las alertas y `adminEmail` es el usuario del panel:

   ```bash
   npx cdk deploy Vigia --profile <tu-perfil> -c alertEmail=<correo-alertas> -c adminEmail=<correo-admin>
   ```

   Opcionalmente puedes cambiar los modelos con `-c modelId=...` y `-c fallbackModelId=...`.

5. Confirma la suscripción de SNS desde el correo que te llega.
6. Entra a `<SiteUrl>/admin` con la contraseña temporal que Cognito manda a `adminEmail` y cámbiala.
7. (Opcional) Carga los monitores de la demo con los valores de las salidas `TableName` y `SiteUrl`:

   ```bash
   TABLE_NAME=<TableName> SITE_URL=<SiteUrl> AWS_PROFILE=<tu-perfil> AWS_REGION=us-east-2 npx tsx scripts/seed-monitors.mts
   ```

### Desarrollo local del frontend

Copia `web/.env.example` a `web/.env.local`, pon la URL de tu despliegue en `VIGIA_API_URL` y ejecuta:

```bash
npm run web:dev
```

Vite redirige `/api` y `/config.json` al sitio desplegado.

### Eliminar los recursos

```bash
npx cdk destroy Vigia --profile <tu-perfil>
```

## Decisiones de diseño

- **Serverless de punta a punta:** no hay servidores que administrar y el costo sigue al uso real.
- **Tabla única en DynamoDB** con TTL para que el historial se limpie solo y el almacenamiento no crezca.
- **Diagnóstico asíncrono:** la IA nunca retrasa la revisión de los sitios.
- **Un solo dominio en CloudFront** para el sitio y la API: sin CORS y con los mismos headers de seguridad.
- **Una organización, un administrador:** Vigía es la página de estado de un equipo. Los visitantes no necesitan cuenta; solo el administrador inicia sesión.

## Mejoras futuras

- **Varios usuarios y equipos**, cada uno con sus propios monitores (multi-tenant).
- **Inicio de sesión con Google** mediante la federación de Cognito, limitado a una lista de correos permitidos.
- **Indicarle al modelo** que no incluya nombres de hosts ni IPs en el resumen público.
- **Revisiones desde varias regiones** para distinguir una caída real de un problema de red local.
- **Más canales de alerta:** Slack, Microsoft Teams o webhooks.
- **Ventanas de mantenimiento** para no abrir incidentes durante cambios planeados.

## Tecnologías

TypeScript · AWS CDK · Powertools for AWS Lambda · AWS SDK for JavaScript v3 · React 19 · Vite · AWS Amplify (Auth) · gráficas SVG hechas a mano.

## Licencia

MIT
