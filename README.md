# PandaBet

Plataforma web full-stack de análisis cuantitativo para mercados de totales y detección de valor esperado positivo (**+EV**) en **Fútbol**, **NBA**, **NHL** y **NFL / NCAAF**.

## Características principales

- **Motor cuantitativo multimodelo**:
  - **Poisson Bivariado + xG + Elo** (covarianza compartida $\lambda_3$ y calibración de fuerza Elo).
  - **Dixon-Coles ($\rho$)** para ajuste de correlación en marcadores bajos.
  - **Binomial Negativa ($\alpha$)** para partidos con sobredispersión.
  - **ML Gradient Boosting (GBDT)** con interacciones no lineales (ritmo, fragilidad defensiva, calidad de tiro/EPA y descanso).
  - **Consenso Ensemble adaptativo por deporte** con calibración Platt.
- **Laboratorio de Modelos**:
  - **Comparativa por Deporte (+EV)** para asignar algoritmos de forma independiente a cada deporte y observar en vivo cómo varía la detección de +EV y el stake Kelly antes de apostar.
  - **Simulador Manual** interactivo con ajuste de $\lambda$, Elo, $\lambda_3$, $\rho$, $\alpha$ y variables ML.
- **Cartelera en vivo y Combinadas**: ingesta automática desde ESPN (y soporte opcional para The Odds API), matriz de marcadores exactos y cálculo de combinadas con correlación en el mismo partido.
- **Auditoría y Estadísticas**: evaluación retrospectiva de modelos (Yield, Brier Score, CLV y acierto) con gráficos interactivos en **D3** y **Recharts**.
- **Gestión de Bankroll y Reportes PDF**: criterio de Kelly fraccional, liquidación automática con marcadores reales, persistencia en **Neon PostgreSQL** (con respaldo local automático) y exportación mensual en PDF.

## Stack tecnológico

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Recharts, D3, Lucide Icons, jsPDF
- **Backend**: Express (`server.ts`) con middleware de Vite en desarrollo, servicio estático de `dist/` en producción y persistencia en Neon PostgreSQL (`@neondatabase/serverless`)

## Inicio rápido

### 1. Clonar e instalar dependencias

```bash
git clone <URL_DE_TU_REPOSITORIO>
cd pandabet
npm install
```

### 2. Configurar variables de entorno

Copia el archivo de ejemplo y completa las variables opcionales que necesites:

```bash
cp .env.example .env
```

| Variable | Obligatoria | Descripción |
| --- | :---: | --- |
| `PORT` | No | Puerto del servidor Express (por defecto `3000`). |
| `NODE_ENV` | No | `development` o `production`. |
| `ODDS_API_KEY` | No | Clave opcional de [The Odds API](https://the-odds-api.com). Si se omite, el servidor usa datos en vivo de ESPN automáticamente. |
| `DATABASE_URL` | No | Cadena de conexión de **Neon PostgreSQL** (también detecta `POSTGRES_URL` en Vercel). Crea las tablas automáticamente y sincroniza historial, bankroll, alertas y combinadas entre dispositivos. |
| `APP_URL` | No | URL pública de despliegue. |

### 3. Ejecutar en desarrollo

```bash
npm run dev
```

La aplicación estará disponible en `http://localhost:3000`.

### 4. Verificar tipos y compilar para producción

```bash
npm run lint
npm run build
NODE_ENV=production npm start
```

## Estructura del proyecto

```text
├── .github/workflows/ci.yml   # Integración continua (TypeScript + Vite build)
├── server.ts                  # Servidor Express, ingesta ESPN/Odds API y endpoints REST
├── index.html                 # Punto de entrada HTML con favicon y metadatos PandaBet
└── src/
    ├── App.tsx                # Layout principal, estado global y persistencia local
    ├── components/            # Vistas (Cartelera, Laboratorio, Auditoría, Bankroll, PDF, etc.)
    ├── lib/                   # Motor cuantitativo (dixonColes.ts), PDF y timezone
    └── types/                 # Tipos compartidos y metadatos de deportes/modelos
```

## Endpoints de API

- `GET /api/health` — Estado del servidor, fuente activa del feed y caché de partidos.
- `GET /api/markets` — Cartelera en vivo con parámetros cuantitativos y líneas de mercado.
- `GET /api/results/audit` — Partidos finalizados reales para auditoría de modelos.
- `POST /api/model/evaluate` — Evaluación remota de parámetros del Laboratorio de Modelos.
- `POST /api/settlements/check` — Liquidación automática de apuestas pendientes contra marcadores finales.
- `GET /api/db/workspace` · `POST /api/db/bets` · `PATCH /api/db/bets/:id` · `DELETE /api/db/bets/:id` · `PUT /api/db/settings` · `PUT /api/db/parlay` — Persistencia sincronizada en Neon PostgreSQL.

## Despliegue en Vercel

El proyecto incluye `vercel.json` y el punto de entrada serverless `api/index.ts` configurados para servir el frontend compilado en `dist/` y todas las rutas `/api/*` en Vercel Functions:

1. Importa tu repositorio de GitHub desde [vercel.com/new](https://vercel.com/new) (o ejecuta `vercel` localmente tras iniciar sesión con `vercel login`).
2. *(Recomendado)* Conecta una base de datos **Neon Postgres** desde **Vercel Storage** para inyectar `DATABASE_URL` automáticamente y sincronizar apuestas, bankroll y preferencias entre todos tus dispositivos.
3. *(Opcional)* Agrega `ODDS_API_KEY` en **Project Settings → Environment Variables**. Si no se define, el backend consulta automáticamente los datos en vivo de ESPN.

## Licencia

Distribuido bajo la licencia [MIT](./LICENSE).
