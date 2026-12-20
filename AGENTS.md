# AGENTS.md — reels-inmobiliarios v2

Fuente única de verdad para agentes (Claude, Gemini, Codex…). `CLAUDE.md` y `GEMINI.md` solo importan este archivo.

## Qué es

Pipeline que convierte **1 vídeo bruto o un lote de fotos** de un inmueble en un reel vertical
`1080×1920 @ 30 fps` con IA (**solo Gemini nativo**) y render **solo Remotion**.
FFmpeg es un toolkit determinista (probe, reencuadre, etalonaje, proxy, loudnorm, auditoría), nunca motor de render.

## Mapa del monorepo (pnpm workspaces)

| Ruta                | Paquete           | Responsabilidad                                                                 |
| ------------------- | ----------------- | ------------------------------------------------------------------------------- |
| `packages/core`     | `@reels/core`     | Dominio puro: vocabulario, Zod schemas, estilos, reglas deterministas. Sin I/O. |
| `prompts/`          | `@reels/prompts`  | Prompts por capas (`base/`, `styles/`) + `builder.ts` (único ensamblador).      |
| `packages/db`       | `@reels/db`       | Drizzle ORM + PostgreSQL: `tenants`, `brand_kits`, `jobs`, `plan_versions`.     |
| `packages/remotion` | `@reels/remotion` | Composición `Reel` y 4 plantillas con tokens de `BrandKit`.                     |
| `apps/api`          | `@reels/api`      | Fastify: REST + multipart + SSE de progreso. Encola en BullMQ.                  |
| `apps/worker`       | `@reels/worker`   | BullMQ: FFmpeg toolkit → Gemini → plan → Remotion → loudnorm → auditoría.       |

Dependencias permitidas entre paquetes: `core` ← `prompts` ← `worker`; `core` ← `db` ← `api`/`worker`; `core` ← `remotion` ← `worker`.
`core` no importa nada del monorepo. Ninguna app importa de otra app.

## Comandos

```bash
pnpm install
docker compose up -d          # PostgreSQL + Redis locales
pnpm db:migrate               # aplica migraciones Drizzle
pnpm check                    # typecheck + lint + test (obligatorio antes de cada commit)
pnpm dev:api / pnpm dev:worker
```

## Glosario único (prohibido usar sinónimos)

- Nota libre del comercial: **`note`** (nunca `propertyInfo` ni `briefing`).
- Textos de clip: **`title`** y **`subtitle`** (nunca `caption` ni `subtitle_detail`).
- Colores de marca: **`primaryColor`**, **`accentColor`**, **`surfaceColor`**, **`textOnAccent`** (validados WCAG).
- Datos estructurados del inmueble: **`facts`** (`propertyType`, `operation`, `price`, `location`, `areaM2`, `rooms`, `bathrooms`).
- Entrada: **`MediaSource`** (`kind: 'video' | 'photos'`). Plan: **`ReelPlan`**. Props Remotion: **`ReelProps`**.
- Identificadores en camelCase en TS, JSON, IA y props. Columnas SQL en snake_case (solo dentro de `packages/db`).

## Reglas de arquitectura (no negociables)

1. **Zod es la fuente única de verdad**: inputs HTTP, `ReelPlan`, `BrandKit`, `ReelProps` y el `responseJsonSchema`
   de Gemini (`geminiResponseSchema()` en core). Nunca escribas un JSON Schema a mano.
2. **Lo estructurado manda**: `facts` > `note` > IA verificada. Una cifra de la IA sin respaldo se descarta.
3. **Prompts**: solo en `prompts/`. System estático (base + estilo) separado del User dinámico.
   Prohibido `.replace()` sobre prompts (regla ESLint) y prohibido escribir prompts dentro de servicios.
   Cualquier cambio en `prompts/` exige subir `PROMPT_VERSION`.
4. **Reglas deterministas en core**: nada de lógica editorial en worker/api/remotion. Las reglas nunca borran
   textos del plan (un `clean_no_text` conserva `title`/`subtitle`).
5. **Un único formato de salida**: `1080×1920`, `30 fps`, H.264 `yuv420p` `bt709`, AAC 48 kHz,
   `-14 LUFS / -1.5 dBTP`.
6. **Los avisos nunca se pierden**: todo aviso va a `ReelPlan.warnings` o al job.
7. **No copiar código de v1** (`src/server.ts`, `src/openai.service.ts`, `public/index.html`).
   `docs/v1-audit.md` es referencia de reglas de negocio, de solo lectura.

## Convenciones de código

- TypeScript estricto (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`).
- ESM; imports relativos con sufijo `.js`; `import type` para tipos.
- Funciones puras y testeables; el I/O se inyecta (repos, colas, runner de FFmpeg, cliente Gemini).
- Tests con Vitest junto al código (`*.test.ts`). Los tests que requieren binarios o servicios
  (FFmpeg, PostgreSQL, Redis, Chrome) se saltan solos si no están disponibles.
- Errores de dominio tipados (`PlanValidationError`, `ToolkitError`, `AiError`), nunca mensajes genéricos que oculten la causa.

## Flujo de trabajo

- Ramas `v2/*`. Commits atómicos por sub-bloque, con `pnpm check` en verde.
- No añadir dependencias sin justificarlas en `docs/architecture.md` (sección Dependencias).
- Actualiza `docs/plan.md` (checkboxes) al cerrar cada entregable.

## Documentación

- `docs/architecture.md`: arquitectura, contratos, decisiones y dependencias.
- `docs/plan.md`: hoja de ruta por hitos.
- `docs/v1-audit.md`: auditoría histórica de v1 (solo lectura).
