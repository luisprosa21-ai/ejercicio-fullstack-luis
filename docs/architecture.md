# Arquitectura v2

## 1. Visión general

```text
                ┌──────────────┐   multipart + payload JSON (Zod)
 cliente ─────▶ │  apps/api     │──────────────┐
   ▲  SSE       │  Fastify      │              ▼
   └────────────│  REST + SSE   │        PostgreSQL (jobs, plan_versions, brand_kits, tenants)
                └──────┬───────┘              ▲
                       │ BullMQ (Redis)       │
                       ▼                      │
                ┌──────────────────────────────┴───────────────────────────────┐
                │ apps/worker                                                  │
                │ 1 probe (ffprobe + rotación)                                 │
                │ 2 analyze: Gemini Files API (vídeo) | multimodal directo (fotos) │
                │ 3 plan: normalizePlan() de @reels/core → plan_versions       │
                │ 4 prepare: reencuadre 9:16 + etalonaje por estilo + tpad     │
                │ 5 render: Remotion (1080×1920, 30 fps)                       │
                │ 6 loudnorm 2 pasadas (-14 LUFS / -1.5 dBTP)                  │
                │ 7 audit: blackdetect + freezedetect + ebur128                │
                └──────────────────────────────────────────────────────────────┘
```

Un job avanza por las etapas `queued → probe → analyze → plan → prepare → render → loudnorm → audit → done`.
Cada etapa publica un `ProgressEvent` (contrato Zod en core) vía `job.updateProgress()`; la API lo reenvía por SSE
leyendo `QueueEvents` de BullMQ, y el estado persistente vive en la tabla `jobs`.

## 2. Decisiones cerradas

| Tema                     | Decisión v2                                                                                                                                                      | Motivo (ver `v1-audit.md`)                             |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Entradas                 | `MediaSource`: 1 vídeo **o** 3–30 fotos                                                                                                                          | v1 solo aceptaba 1 vídeo (§7.1)                        |
| Metadatos                | `facts` estructurados opcionales + `note` libre; `facts` > `note` > IA                                                                                           | v1 dependía de regex sobre texto libre (§7.6)          |
| IA                       | Solo Gemini (`@google/genai`): Files API para vídeo, `inlineData` para fotos                                                                                     | Se elimina OpenAI BYOK y los 40 frames (§7.9)          |
| Esquema IA               | `responseJsonSchema` generado desde Zod (`geminiResponseSchema()`)                                                                                               | v1 mantenía un JSON Schema manual + `toGeminiSchema()` |
| Render                   | Solo Remotion. FFmpeg = toolkit                                                                                                                                  | Divergencias entre motores (§5.2, §7.5)                |
| Etalonaje                | Por estilo, aplicado en el preprocesado FFmpeg                                                                                                                   | v1 ignoraba `style.grade` en Remotion (§7.3)           |
| `bold_showcase`          | Plantilla propia (`wipe`, rótulo `boxed`, Archivo Black)                                                                                                         | v1 lo mapeaba a `urban_dynamic` (§7.2)                 |
| Hook                     | `clips[0].textLayout` se respeta siempre; `hookVariant` solo gobierna el _timing_                                                                                | Conflicto layout/variante (§7.4)                       |
| Ritmo y duración         | Sin cuotas por estilo: la IA decide clips y duraciones; core solo aplica barandillas anchas (clip 1,2–7 s, hook ≤ 4 s, total ≤ 38 s, rachas ≤ 9 s)               | Prompt 4 s vs código 5,5 s (§7.8)                      |
| `music_mood`             | Eliminado; solo `musicId`                                                                                                                                        | Campo sin uso (§7.10)                                  |
| Watermark                | Token del `BrandKit` (`watermark: boolean`)                                                                                                                      | No configurable en v1 (§7.11)                          |
| Colores                  | 4 roles con validación WCAG (ver §4)                                                                                                                             | Semántica ambigua (§7.7)                               |
| Textos de planos limpios | Nunca se borran del plan; Remotion no los pinta                                                                                                                  | Borrado destructivo en v1 (§5.2)                       |
| Dirección de arte        | Solo guardarraíles de contrato: hook en `cut` y con texto, transición del vocabulario de Remotion. Sin cuotas de `clean_no_text`, swaps ni topes de transiciones | Sobreescrituras silenciosas del criterio de la IA      |
| Metraje                  | Nunca se inventa: los clips solo se recortan (giro, tope de estilo, solape); por debajo de 1,2 s se descartan                                                    | Alargar `endSec` metía giros y frames descartados      |
| Inventario `hero`        | Un atractivo `hero` sin clip genera un aviso; no se insertan clips sintéticos                                                                                    | Rescates artificiales de `valueInventory`              |
| Precio                   | `showPrice = brandKit.showPrice && precio válido`; `detailsLine` siempre determinista                                                                            | Precios sin moneda descartados (§5.3)                  |
| Avisos                   | Todos en `ReelPlan.warnings` y en el job                                                                                                                         | Avisos perdidos (§5.3)                                 |
| Estado                   | PostgreSQL + BullMQ (persistente, multi-proceso)                                                                                                                 | Estado 100 % en memoria                                |

## 3. Contratos (Zod, `@reels/core`)

- `MediaSource` (`schemas/media.ts`): `{ kind: 'video', video }` | `{ kind: 'photos', photos[3..30] }`.
- `PropertyFacts` (`schemas/property.ts`): 7 campos opcionales, `.strict()`.
- `JobRequest` (`schemas/job-input.ts`): `{ facts, note?, style: 'auto' | StyleId, brandKitId?, tenantId? }`.
  Exige `note` (10–3000 caracteres tras `sanitizeNote()`) o al menos un dato en `facts`.
- `BrandKit` (`schemas/brand-kit.ts`): colores, `fonts`, `labelStyle`, `logo`, `watermark`, `ctaText`, `showPrice`.
- `AiVideoPlan` / `AiPhotoPlan` (`schemas/reel-plan.ts`): lo que genera Gemini. Sin topes de longitud
  (el dominio recorta de forma determinista); orden de claves `valueInventory` antes que `clips`.
- `ReelPlan`: plan normalizado y versionado en `plan_versions`.
- `ReelProps` (`schemas/reel-props.ts`): props de la composición Remotion `Reel`.
- `ProgressEvent`: contrato de progreso compartido entre worker, BullMQ y SSE.

Flujo de transformación: `AiPlan --normalizePlan()--> ReelPlan [--reviewPlan--> ReelPlan] --planToProps()--> ReelProps`.

**Revisión editorial (pasada 2, `reviewPlan`).** Tras normalizar, el worker envía a Gemini solo texto: la vista
compacta `projectPlanForReview()` (estilo, datos, highlights, atractivos `hero` y por clip `i`, `room`, `dur`,
`hero`, `text`, `title`, `subtitle`) con el system `prompts/base/review.md`. Es un revisor conservador: la pasada 1
vio el vídeo y la 2 no, así que solo corrige fallos claros de retención y de copy y respeta el criterio visual.
La respuesta es un delta (`ReviewResult`: `approved` + hasta 3 parches `reorder` | `editCopy`) con
`responseJsonSchema` desde Zod, `maxOutputTokens` 2048 (incluye el razonamiento) y razonamiento `minimal`, o `low`
si el modelo no lo admite. No hay `trim`: recortar a ciegas por el final puede amputar el remate de un paneo.
`applyReviewPatches()` (core) aplica los parches de forma determinista: `editCopy` pasa `cleanLabel`; `reorder`
exige una permutación completa sin rachas ni jump cuts, y solo puede cambiar el hook si el actual no es `hero`, el
nuevo sí lo es y tiene rótulo. Tras cambiar el hook, entra en `cut`, toma su rótulo como `hookTitle`, se ajusta a
`HOOK_MAX_SEC` y se vuelve a resolver `hookVariant`. Es fail-open: error, timeout, JSON cortado (`AI_TRUNCATED`) o
fuera de esquema dejan el plan normalizado y un aviso.
Se versiona como `review_raw` (respuesta) y `reviewed` (plan con parches); `usage` guarda los tokens de cada pasada.
Variables: `REVIEW_ENABLED`, `GEMINI_REVIEW_MODEL`, `REVIEW_MAX_OUTPUT_TOKENS`, `REVIEW_TIMEOUT_MS`.

## 4. BrandKit y estilos

| Token          | Rol                                          | Validación                                       |
| -------------- | -------------------------------------------- | ------------------------------------------------ |
| `primaryColor` | Marca: barra de progreso, divisores, líneas  | contraste ≥ 3:1 con `surfaceColor` (WCAG 1.4.11) |
| `accentColor`  | Realce: botón CTA, píldoras, rótulos `boxed` | —                                                |
| `surfaceColor` | Paneles: EndCard, cajas de rótulo            | —                                                |
| `textOnAccent` | Texto sobre `accentColor`                    | contraste ≥ 4,5:1 con `accentColor` (WCAG AA)    |

`fonts` y `labelStyle` son opcionales: si faltan se usan los del estilo (`STYLES[id].defaultFonts`/`defaultLabelStyle`).
Los 4 estilos (`styles.ts`) definen ritmo, transición por defecto, ciclo de layouts de respaldo, etalonaje, zoom y velo;
el `BrandKit` define la identidad. Las transiciones y layouts de cada clip los decide Gemini (guiado por el prompt del estilo).
Así un cliente cambia de imagen sin duplicar plantillas.

| Estilo             | Clip (s) | Transición por defecto | Rótulo                  | Tipografía                           |
| ------------------ | -------- | ---------------------- | ----------------------- | ------------------------------------ |
| `editorial_luxury` | 2,5–4,0  | fade (12 f)            | plain                   | Playfair Display + Plus Jakarta Sans |
| `urban_dynamic`    | 1,5–2,8  | slide (8 f)            | pill                    | Montserrat + Inter                   |
| `warm_minimal`     | 2,0–3,5  | fade (9 f)             | plain + línea de acento | Cormorant Garamond + DM Sans         |
| `bold_showcase`    | 1,5–2,8  | wipe (8 f)             | boxed                   | Archivo Black + Archivo              |

## 5. Prompts por capas

```text
prompts/base/video.md | photos.md   ← capa de medio
prompts/base/editorial-core.md      ← criterio editorial común
prompts/base/security.md            ← regla anti prompt-injection
prompts/styles/<estilo>.md          ← uno (estilo forzado) o los cuatro (auto)
prompts/builder.ts                  ← ensamblador puro, expone PROMPT_VERSION
```

- **System** (estático por combinación medio × estilo): solo contenido de los `.md`, sin datos del job.
- **User** (dinámico): duración o nº de fotos, `facts` no nulos, reglas de marca y `note` aislada en `<nota_inmueble>`.
  Los campos `null`/`undefined` se omiten (nunca se escribe "sin dato").
- Sin `.replace()`: el builder concatena secciones. ESLint lo prohíbe fuera de `prompts/`.

## 6. Toolkit FFmpeg (worker)

Preservado de v1 (ver `v1-audit.md` §4.1): `ffprobe` con rotación de móvil, reencuadre 9:16 con blur a 180×320,
etalonaje `eq` + `unsharp` por estilo, `tpad=stop_mode=clone:stop_duration=2` con `-frames:v` exacto,
proxy 540p (`-g 15`), `loudnorm` en 2 pasadas con `aresample=48000`, y auditoría `blackdetect`/`freezedetect`/`ebur128`
en una pasada a 360 px. Los constructores de argumentos son funciones puras con tests.

## 7. Persistencia

- `tenants`: clientes (agencias).
- `brand_kits`: tokens `BrandKit` (jsonb validado con Zod) por tenant; uno marcado `is_default`.
- `jobs`: estado, etapa, progreso, `input` (JobRequest), `media` (MediaSource), salida, avisos y error.
- `plan_versions`: historial inmutable de planes por job (`ai_raw`, `normalized`, `edited`), con `prompt_version` y `model`.

## 8. API HTTP (`apps/api`)

| Método y ruta                                              | Descripción                                                                                                                |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/jobs`                                            | `multipart/form-data`: campo `payload` (JSON `JobRequest`) + `video` (1) **o** `photos` (3–30). Responde `202` con el job. |
| `GET /v1/jobs/:id`                                         | Estado, etapa, progreso, avisos, error tipado, auditoría y enlaces.                                                        |
| `GET /v1/jobs/:id/events`                                  | SSE: `progress` (estado inicial + eventos en vivo), `done` o `failed` y cierre. Latido cada 15 s.                          |
| `GET /v1/jobs/:id/plan`                                    | Último `ReelPlan` normalizado con `promptVersion` y `model`.                                                               |
| `GET /v1/jobs/:id/video`                                   | MP4 final con soporte `Range`; `?download=1` lo sirve como adjunto.                                                        |
| `POST /v1/tenants` · `POST/GET /v1/tenants/:id/brand-kits` | Alta de clientes y de `BrandKit` validados (WCAG).                                                                         |

El tipo real de cada fichero se detecta por firma binaria, nunca por la extensión ni el `Content-Type` del cliente.
Si `APP_API_KEY` está definida, `/v1/*` exige `X-API-Key` o `Authorization: Bearer`.

## 9. Ejecución y almacenamiento

- API y worker comparten `STORAGE_DIR` (disco compartido o volumen). Las rutas relativas se resuelven desde la raíz
  del monorepo. Estructura: `jobs/<id>/input/` (subidas), `jobs/<id>/work/` (clips, fotos, música, render intermedio),
  `jobs/<id>/proxy.mp4` y `jobs/<id>/reel.mp4`.
- Remotion carga los assets desde un servidor HTTP de solo lectura en `127.0.0.1` (puerto efímero por render).
  El bundle se compila una vez por proceso del worker.
- `AI_PROVIDER=fixture` activa un planner determinista **sin IA** para tests y pruebas locales sin clave.
  No es un proveedor alternativo: el esquema de entorno lo prohíbe con `NODE_ENV=production`.

## 10. Dependencias

Solo las especificadas para v2 más las imprescindibles, justificadas aquí:

| Paquete                                                                                                               | Dónde             | Justificación                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `zod`                                                                                                                 | core, api, worker | Contratos (fuente única), `z.toJSONSchema` para Gemini, validación de entorno                                                                         |
| `@google/genai`                                                                                                       | worker            | Gemini nativo (Files API + multimodal)                                                                                                                |
| `remotion`, `@remotion/transitions`, `react`, `react-dom`                                                             | remotion          | Composición y transiciones `fade`/`slide`/`wipe`                                                                                                      |
| `@remotion/bundler`, `@remotion/renderer`                                                                             | worker            | Bundle y render en servidor                                                                                                                           |
| `@remotion/fonts` + `@fontsource/*` (8 familias)                                                                      | remotion          | Fuentes OFL **autoalojadas** (como en v1): render determinista y sin red. Se descartó `@remotion/google-fonts` porque descarga fuentes en cada render |
| `@remotion/cli` (dev)                                                                                                 | remotion          | Remotion Studio para diseñar plantillas                                                                                                               |
| `fastify`, `@fastify/multipart`                                                                                       | api               | HTTP y subida multipart en streaming                                                                                                                  |
| `bullmq`                                                                                                              | api, worker       | Cola persistente en Redis y eventos de progreso (`QueueEvents`)                                                                                       |
| `drizzle-orm`, `postgres`                                                                                             | db                | ORM y driver PostgreSQL (postgres.js, sin dependencias nativas)                                                                                       |
| `drizzle-kit` (dev)                                                                                                   | db                | Generación de migraciones SQL                                                                                                                         |
| `tsx` (dev)                                                                                                           | raíz              | Ejecutar las apps TypeScript sin paso de build (igual que v1)                                                                                         |
| `typescript`, `vitest`, `eslint`, `typescript-eslint`, `@eslint/js`, `eslint-config-prettier`, `prettier`, `@types/*` | raíz y paquetes   | Tooling exigido                                                                                                                                       |

`typescript` se fija en `~6.0` porque `typescript-eslint` aún no soporta TypeScript 7.
