# Auditoría Técnica del Proyecto — v1 (`reels-inmobiliarios`)

Documento de auditoría estrictamente factual sobre el estado actual del repositorio (v1). Todos los comportamientos, contratos, parámetros y limitaciones descritos a continuación han sido verificados directamente en el código fuente.

---

## 1. Flujo real de extremo a extremo

El sistema soporta **dos modos de ejecución** expuestos desde una SPA estática (`public/index.html`) contra un servidor Express (`src/server.ts`):
- **Modo automático en un paso (`POST /api/process`):** subida → análisis → reglas editoriales automáticas → render → normalización de audio → auditoría → MP4.
- **Modo revisión en dos pasos (`POST /api/analyze` → editor web → `POST /api/render`):** análisis → generación de miniaturas y proxy de vista previa → edición manual en navegador con `@remotion/player` → render manual → normalización de audio → auditoría → MP4.

> **Nota de ingesta:** El sistema procesa **un único archivo de vídeo bruto por trabajo** (`upload.single('video')`, `files: 1` en `src/server.ts:153, 547`). La ingesta de múltiples vídeos brutos para un mismo reel está **No implementado en v1**.

### Etapa 0: Arranque y configuración del servidor
1. **Carga y vigilancia de `.env` (`src/env.ts:1-67`):** `src/server.ts:2` importa `src/env.ts` antes que cualquier otro módulo. `applyEnvFile()` parsea `.env` sin sobrescribir variables ya presentes en el entorno del sistema y `watchFile` sondea cambios cada `1000 ms` notificando a `onEnvReload`.
2. **Inicialización HTTP y verificación de binarios (`src/server.ts:461-506, 881-888`):** Configura `trust proxy` (`trustProxySetting()`, `src/security.ts:29-36`), CORS (`corsOptions()`, `src/security.ts:20-26`), estáticos en `public/`, router interno `/render-assets` restringido a loopback (`127.0.0.1`, `::1`, `::ffff:127.0.0.1`), comprobación asíncrona de `ffmpeg`/`ffprobe` (`checkFfmpeg()`, `src/video.service.ts:170-178`) y limpieza periódica de trabajos cada 5 min (`cleanupOldJobs()`, `src/server.ts:828-847`).

### Etapa 1: Configuración en cliente, validación opcional de clave e ingesta HTTP
1. **Descubrimiento de capacidades (`GET /api/config`, `src/server.ts:508-512`; `public/index.html:551-572`):** Devuelve `{ demoEnabled, engine, aiProvider, aiModel, authRequired }` llamando a `resolveAiProvider()` (`src/gemini.service.ts:34-44`) y `resolveEngine()` (`src/remotion.service.ts:57-64`).
2. **Pre-validación BYOK de OpenAI (solo si `aiProvider === 'openai'` y `!demo`):** El frontend llama a `POST /api/check-key` (`public/index.html:691-709`, `src/server.ts:514-529`), protegido por `rateLimit('check-key')` (20 req / 10 min) y `requireApiKey`. Invoca `sanitizeApiKey()` y `checkApiKey()` (`src/openai.service.ts:265-287`), que ejecuta `client.models.retrieve('gpt-5.4')`.
3. **Subida y guardas (`POST /api/process` o `POST /api/analyze`, `src/server.ts:532-604`):**
   - `uploadGuards` aplica en cadena: `rateLimit('process', processLimits)` (`src/security.ts:66-96`), `requireApiKey` (`src/security.ts:52-60`), control de cola activa `< maxQueuedJobs()` (`src/server.ts:535-542`), asignación de `req.jobId = randomUUID()`, y `upload.single('video')` con `multer.diskStorage` guardando en `<TMP_ROOT>/<jobId>/input.<ext>` (`src/server.ts:145-158`).
   - `acceptUpload(mode)` (`src/server.ts:554-601`) sanea la nota con `sanitizeNote()` (`src/note.ts:21-34`), valida presencia de vídeo, formato de `apiKey` (si aplica) y longitud de `propertyInfo` (10–3000 caracteres).
   - Carga `brand.json` desde disco en cada petición (`loadBrandConfig()`, `src/brand.ts:86-134`), crea la entrada en el `Map` en memoria `jobs` con estado `'queued'`, responde `202 { jobId }` y encola `runPipeline(...)` en la promesa secuencial global `pipelineQueue` (`src/server.ts:161, 599`) para asegurar un único pipeline activo simultáneamente.

### Etapa 2: Sondeo del vídeo bruto y contrato `showPrice`
En `runPipeline()` (`src/server.ts:180-218`):
1. Crea `RunRecorder(jobId)` (`src/runlog.ts:166-178`) para trazabilidad en `runs/<YYYYMMDD-HHMMSS>_<jobId8>/`.
2. Ejecuta `suspiciousPhrases(propertyInfo)` (`src/note.ts:49-51`) para añadir aviso si la nota contiene patrones de prompt injection (sin bloquear).
3. Evalúa el contrato `showPrice` (`src/server.ts:210-213`): si `brand.showPrice` es `true` pero `!hasValidPrice(parsePropertyInfo(propertyInfo).price)` (`src/facts.ts:54-73`, `src/openai.service.ts:635-637`), fuerza `brand.showPrice = false` antes de invocar a la IA.
4. Ejecuta `probeVideo(videoPath)` (`src/video.service.ts:103-136`) con `ffprobe` para obtener duración, dimensiones reales tras aplicar rotación y bandera `isVertical`. También ejecuta `probeMedia(videoPath)` (`src/runlog.ts:78-122`) para registrar metadatos detallados (códec, VFR, color, audio) en `run.json`.

### Etapa 3: Análisis del vídeo y generación del plan (`ReelPlan`)
En `runPipeline()` (`src/server.ts:224-260`) se toma una de tres ramas:
- **Rama A — Gemini vídeo nativo (`analysis.kind === 'gemini'`):** Llama a `analyzePropertyWithGemini()` (`src/gemini.service.ts:213-346`):
  1. Sube el bruto mediante `ai.files.upload(...)` (`src/gemini.service.ts:240`).
  2. Sondea `ai.files.get(...)` cada `2000 ms` en `waitUntilActive()` hasta estado `ACTIVE` (`src/gemini.service.ts:174-189`).
  3. Llama a `ai.models.generateContent(...)` con el vídeo (a `videoFps(videoDuration)`) + duración + nota envuelta (`wrapNote()`), `systemInstruction` (`buildGeminiPrompt()`), `responseSchema` (`toGeminiSchema(REEL_SCHEMA)`) y opcionalmente `thinkingConfig` (`src/gemini.service.ts:256-285`).
  4. En `finally`, elimina el vídeo remoto con `ai.files.delete(...)` (`src/gemini.service.ts:342-344`).
- **Rama B — OpenAI por fotogramas (`analysis.kind === 'openai'`):**
  1. Extrae hasta 40 fotogramas JPEG (1 cada 1,5 s, ancho 512 px) con `extractFrames()` (`src/video.service.ts:138-164` usando `frameTimestamps()` de `src/clips.ts:521-526`).
  2. Llama a `analyzeProperty()` (`src/openai.service.ts:300-355`), que codifica los JPEG en base64 y ejecuta una escalera de hasta 4 estrategias (`responses+reasoning` → `responses` → `chat+json_schema` → `chat+json_object`).
  3. Elimina la carpeta temporal `frames/` (`src/server.ts:240`).
- **Rama C — Modo demo sin IA (`analysis.kind === 'demo'`):**
  1. Llama a `buildDemoPlan()` (`src/demo.service.ts:45-106`), que parsea la nota con `parsePropertyInfo()`, elige estilo por regex (`pickDemoStyle()`), reparte clips uniformemente sobre el 90 % central del vídeo y pasa `sanitizeArtDirection()`.
  2. Aplica `applyBrandToPlan()`, sobrescribe `visual_style` y `selected_music_id` si hubo `forcedStyle` (`src/server.ts:244-250`).

### Etapa 4: Parseo, verificación factual, Quality Gate y saneamiento del plan
Tanto `analyzeProperty()` (`src/openai.service.ts:333-335`) como `analyzePropertyWithGemini()` (`src/gemini.service.ts:297-299`) pasan el texto crudo del modelo por:
1. `parseJson(text)` (`src/openai.service.ts:456-465`).
2. `normalizePlan(raw, { briefing: propertyInfo })` (`src/openai.service.ts:489-611`), que ejecuta en secuencia:
   - Normalización de tipos de `property` (`textOrNull`, `positiveNumber`).
   - Contraste determinista contra la nota: `verifyFacts(property, briefing)` (`src/facts.ts:111-165`).
   - Limpieza de ciudades/cifras contradictorias en textos de clips, hook y end card (`replaceLocation()`, `figureMismatches()`, `src/facts.ts:171-206`).
   - Quality Gate de zonas de servicio: `rejectServiceAreas()` (`src/clips.ts:535-552`, apoyado en `src/rooms.ts:93-124`).
   - Primera pasada de dirección de arte: `sanitizeArtDirection()` (`src/styles.ts:315-395`).
   - Reglas de copy de clips y cierre: `sanitizeCopy()` y `sanitizeEndCard()` (`src/copy.ts:119-222`).
3. Si hubo `forcedStyle`, sobrescribe `normalized.visual_style = forcedStyle`.
4. `applyBrandToPlan(normalized, brand)` (`src/openai.service.ts:639-669`): impone `showPrice`, `brand.ctaText` y re-ejecuta `sanitizeEndCard()`.
5. `runPipeline()` guarda `plan.raw.json` y `plan.json` en `runs/<runId>/` (`src/server.ts:258-259`).

### Etapa 5 (opcional): Revisión interactiva y editor web (`mode === 'review'`)
Si la entrada entró por `POST /api/analyze` (`src/server.ts:263-274`):
1. `buildReview()` (`src/review.ts:74-127`) llama a `editPlan(plan, duration, false, true)` (`src/edit.ts:28-42`), extrae una miniatura JPEG (`270 px` de ancho) del punto medio de cada clip con `frameAt()` (`src/review.ts:27-38`), construye el `ReviewPayload` y el servidor guarda `plan.review.json` y cambia el estado del job a `'review'`.
2. En paralelo (no bloqueante), `buildPreviewProxy()` (`src/server.ts:281-291`) genera `<jobDir>/preview-proxy.mp4` con `makePreviewProxy()` (`src/proxy.ts:22-51`: 540p, keyframe cada 15 frames, sin audio) para scrubbing fluido.
3. El navegador monta `window.ReelPreview` (`preview/index.tsx` empaquetado en `public/preview/preview.js` con `scripts/build-preview.ts`), que traduce el estado del editor vía `buildPreviewProps()` (`src/reel-props.ts:75-122`) al `<Player>` de `@remotion/player` usando los mismos componentes React de `remotion/Root.tsx`.
4. El usuario puede editar orden, tiempos (±0,5 s), añadir/borrar clips, textos, layouts, estilo visual, música, toggles de end card, color de acento, logo y watermark; al confirmar, envía `POST /api/render` (`src/server.ts:617-697`).
5. `POST /api/render` valida el logo subido por firma mágica (`logoExtension()`, `src/review.ts:240-245`), valida el plan editado con `validateRenderRequest()` (`src/review.ts:146-237`), guarda `plan.edited.json` y encola `renderStage(jobId, renderState, true)` en `pipelineQueue`.

### Etapa 6: Edición editorial determinista pre-render y renderizado del vídeo
En `renderStage()` (`src/server.ts:308-377`):
1. `resolveEngine()` (`src/remotion.service.ts:57-64`) decide `remotion` o `ffmpeg` (si se pidió `remotion` con `< 2 GB` de RAM disponible según cgroups/`os.totalmem()`, degrada a `ffmpeg`).
2. Dentro del motor seleccionado se llama primero a `editPlan(plan, duration, manual)` (`src/edit.ts:28-42`):
   - `manual === false`: ejecuta `sanitizeClips()` (`src/clips.ts:179-324`: límites de duración por estilo, recorte de giros, eliminación de solapes, fusión de huecos ≤ 1,2 s, anti-jump-cut < 3 s, topes por `room_type`, eliminación de limpios repetidos, tope de 12 clips, rescate de inventario `hero`, tope total de 38 s, anti-monotonía ≤ 5,5 s, tope 30 % salón-comedor y fallback uniforme) y después `sanitizeArtDirection()` (`src/styles.ts:315-395`).
   - `manual === true`: ejecuta solo `manualArtDirection()` (`src/styles.ts:402-424`) sin reordenar, recortar ni rescatar clips.
3. **Motor Remotion (`renderReelWithRemotion()`, `src/remotion.service.ts:217-377`):**
   - *Fase 1 (FFmpeg):* `preprocessClip()` recorta y escala cada clip a `1080×1920`, `30 fps`, sin audio (`rclip_<i>.mp4`); `extractEndCardFrame()` extrae `endcard_bg.jpg` (540 px) del primer clip `hero` tras el hook (o el hook); `resolveMusicFile()` (`src/config/musicCatalog.ts:92-130`) selecciona el MP3; guarda `props.json` y sobrescribe `remotion/last-props.json`.
   - *Fase 2 (Remotion):* `getBundle()` carga `build/remotion-bundle` (si existe) o compila `remotion/index.ts` con `@remotion/bundler`; `selectComposition()` y `renderMedia()` lanzan Chrome Headless Shell, que descarga clips/música/fuentes/logo por HTTP loopback desde `/render-assets/*` (`src/server.ts:471-506`) y escribe `<jobDir>/reel.mp4` con deadline global (`RENDER_TIMEOUT_MS`).
   - *Fallback automático (`src/server.ts:358-368`):* cualquier error o `RenderTimeoutError` de Remotion captura el fallo, registra un `engineWarning` y re-ejecuta el render completo con el motor FFmpeg.
4. **Motor FFmpeg (`renderReel()`, `src/video.service.ts:501-594`):**
   - Renderiza secuencialmente cada clip con `renderClip()` (`src/video.service.ts:258-313`) + `buildTextOverlay()` (`src/overlays.ts:150-230`) generando `clip_<i>.mp4` (`720×1280`, `30 fps`, sin audio), midiendo fotogramas exactos con `countFrames()` (`src/video.service.ts:421-427`).
   - Genera `end_card.mp4` (3 s / 90 frames) con `renderEndCard()` (`src/video.service.ts:356-419`).
   - Une los segmentos y la música (`resolveMusicFile()`) mediante `planTimeline()` (`src/transitions.ts:30-50`): en modo `segments` (`composeSegments()`, `src/video.service.ts:437-478` + `concat` demuxer con `-c:v copy`) o en modo `graph` (`buildTransitionGraph()`, `src/transitions.ts:58-79`), produciendo `<jobDir>/reel.mp4`.
5. Guarda `render.json` en `runs/<runId>/` (`src/server.ts:376`).

### Etapa 7: Normalización de sonoridad, auditoría, entrega y observabilidad
1. **Normalización de audio (`normalizeLoudness()`, `src/loudness.ts:46-88`; llamado en `src/server.ts:380`):** Si `reel.mp4` tiene pista de audio, ejecuta 2 pasadas de FFmpeg `loudnorm` (medición + ganancia lineal a `−14 LUFS`, pico `−1.5 dBTP`, `LRA 11`), copiando el vídeo sin recodificar (`-c:v copy`) y recodificando el audio a AAC 48 kHz 192 kbps.
2. **Auditoría del MP4 (`auditReel()`, `src/audit.ts:43-94`; llamado en `src/server.ts:389-395`):** Una pasada de FFmpeg a 360 px con `blackdetect`, `freezedetect` (excluyendo los últimos 3 s de end card) y `ebur128`. Solo genera avisos informativos; nunca bloquea la entrega.
3. **Entrega (`src/server.ts:402-444, 792-812`):** El job pasa a `status: 'done'` con `videoUrl: "/api/video/<jobId>"` y `summary`. El cliente lo obtiene por polling cada 2 s en `GET /api/status/:jobId` (`public/index.html:746-782`) y reproduce/descarga desde `GET /api/video/:jobId` (`?download=1` sirve `reel-<jobId8>.mp4`).
4. **Registro post-entrega (`src/server.ts:446-455`, `src/runlog.ts:232-272`):** `rec.recordOutput()` ejecuta `probeMedia(outputPath, true)`, extrae capturas cada segundo (`stills/t000.jpg...`), intenta componer `contact.jpg` y, si `RUN_LOG_VIDEO=1|true|on`, copia `reel.mp4`. Finalmente `rec.finish()` escribe `run.json`.

---

## 2. Inventario de entradas y salidas (Contratos actuales)

### 2.1 Entradas

#### A. Endpoints de análisis/proceso (`POST /api/process` y `POST /api/analyze`, `multipart/form-data`)
| Campo | Obligatorio | Validación / Rango | Origen en código |
|---|---|---|---|
| `video` (file) | Sí | 1 único archivo, máx. `250 MB`, extensiones `.mp4`, `.mov`, `.webm` | `src/server.ts:54, 58, 145-158, 574` |
| `propertyInfo` (string) | Sí | Texto libre; tras `sanitizeNote()`: mín. `10` caracteres, máx. `3000` caracteres | `src/server.ts:570, 577-580`, `src/note.ts:21-34` |
| `visualStyle` (string) | No | `'auto'` (defecto) o uno de `editorial_luxury`, `urban_dynamic`, `warm_minimal`, `bold_showcase` | `src/server.ts:571-572`, `src/styles.ts:9` |
| `demo` (string) | No | `'true'` activa modo demo solo si `DEMO_MODE !== 'false'` | `src/server.ts:57, 563` |
| `apiKey` (string) | Condicional | Obligatorio solo si `!demo` y proveedor efectivo es `openai`; debe cumplir `/^sk-[A-Za-z0-9_-]{20,}$/` | `src/server.ts:567-568, 575-576`, `src/openai.service.ts:265-272` |
| Cabecera `X-API-Key` o `Authorization: Bearer` | Condicional | Obligatoria solo si `APP_API_KEY` está definida en el servidor | `src/security.ts:38-60` |

#### B. Metadatos del inmueble (extraídos de la nota libre `propertyInfo`)
No existen campos de formulario estructurados independientes en la subida (**No implementado en v1**). Todo se introduce en `propertyInfo` y se normaliza a `PropertyData` (`src/openai.service.ts:28-36`, `src/facts.ts:54-73`), donde **los 7 campos son opcionales (admiten `null`)**:
- `type`: `string | null` (reconocidos por regex en `src/facts.ts:20`: `ático`, `dúplex`, `piso`, `chalet`, `adosado`, `villa`, `casa`, `apartamento`, `estudio`, `loft`, `bajo`, `local`, `oficina`, `nave`, `finca`).
- `operation`: `string | null` (`venta`, `alquiler`, `traspaso` en `src/facts.ts:66`).
- `price`: `number | null` (entero/decimal positivo en euros; `src/facts.ts:25-28` exige `€`, `eur` o `euros`, admite sufijos `k`, `mil`, `m`, `millón`/`millones`).
- `location`: `string | null` (en `src/facts.ts:62`, detectado tras la preposición `"en "` seguida de palabras capitalizadas).
- `area_m2`: `number | null` (`src/facts.ts:24` exige sufijo `m2`, `m²`, `mts` o `metros`).
- `rooms`: `number | null` (entero; `src/facts.ts:22, 37-39` admite dígitos o palabras `un/una/uno`..`diez` ante `hab(s)`, `habitación/habitaciones`, `dorm(s)`, `dormitorio(s)`).
- `bathrooms`: `number | null` (entero; `src/facts.ts:23, 85` admite `baño(s)`, `aseo(s)`, y en `noteCandidates` incluye también su suma).

#### C. Endpoint de render manual desde editor (`POST /api/render`, `multipart/form-data`)
Definido en `src/server.ts:614-697` y validado en `src/review.ts:146-245`:
- `payload` (string JSON, máx. `256 KB`):
  - `jobId` (obligatorio, UUID de un job existente en estado con `review` y `state`).
  - `plan`: `{ hook_title?, clips: Array<{ start_sec, end_sec, caption?, subtitle_detail?, room?, room_type?, importance?, block?, continuous_shot?, transition_in?, text_layout?, text_animation? }>, end_card?: { headline?, details_line?, cta? } }`. Límites: `1–20` clips, mín. `1 s`/clip, suma total `≤ 60 s`, rangos dentro de `[0, sourceDuration + 0.05]`.
  - `options`: `{ visualStyle?, musicId?, showPrice?, showLocation?, showArea?, showCta?, accentColor?, logo?: 'brand' | 'upload' | 'none', watermark? }`.
- `logo` (file opcional, máx. `2 MB`): validado por cabecera binaria (magic bytes) para PNG, JPEG o WebP (`logoExtension()`, `src/review.ts:240-245`).

#### D. Configuración de marca (`brand.json`)
Leída en cada petición por `loadBrandConfig()` (`src/brand.ts:86-134`). Ejemplo real en `brand.json:1-8`:
- `agencyName`: `string` (máx. 60 chars, defecto `""`).
- `primaryColor`: `#RRGGBB` o `#RGB` (defecto `#1A1A1A`).
- `accentColor`: `#RRGGBB` o `#RGB` (defecto `#FFFFFF`; se fuerza a `#111111` o `#FFFFFF` si el ratio de contraste con `primaryColor` es `< 3`).
- `logoPath`: ruta relativa a raíz o absoluta (`.png`, `.jpg`, `.jpeg`, `.webp`, defecto `null`). En el repo actual apunta a `assets/brands/logo.png` (existente, 10.411 bytes).
- `ctaText`: `string | null` (máx. 80 chars, defecto `null`).
- `showPrice`: `boolean` (acepta booleano o string `'false'`, defecto `true`).
- `watermark`: declarado opcionalmente en la interfaz `BrandConfig` (`src/brand.ts:20`), pero **no se lee desde `brand.json`** (`src/brand.ts:122-132`); solo se modifica en `/api/render` (defecto efectivo `true`).

#### E. Estilos visuales y assets externos
- **Estilos disponibles (`src/styles.ts:9`):** `editorial_luxury`, `urban_dynamic`, `warm_minimal` (defecto), `bold_showcase`.
- **Música (`src/config/musicCatalog.ts:27-44`):**
  - 11 pistas catalogadas en `assets/music/*.mp3` (`warm_mediterranean_guitar`, `warm_soft_piano`, `warm_acoustic_folk`, `warm_morning_strings`, `urban_clean_deephouse`, `urban_modern_beat`, `urban_lofi_groove`, `urban_future_pop`, `editorial_ambient_piano`, `editorial_cinematic_strings`, `editorial_lounge_jazz`) + `default_fallback` (`assets/music.mp3`) + soporte en editor para `'none'` y pistas sueltas `'file:<nombre>.mp3'`.
  - **Estado real en disco:** existe `assets/music.mp3` (5.276.160 bytes); la carpeta `assets/music/` **no existe** actualmente en el repositorio (`0/11` pistas catalogadas disponibles).
- **Fuentes:**
  - **Remotion (`remotion/fonts.ts:11-24`):** 6 archivos `.woff2` autoalojados en `public/fonts/` (`cormorant-garamond-600.woff2`, `dm-sans-400.woff2`, `montserrat-800.woff2`, `inter-500.woff2`, `playfair-display-600.woff2`, `plus-jakarta-sans-400.woff2`) con sus licencias OFL.
  - **Fuentes de agencia (`src/styles.ts:68, 87, 104, 122`):** busca `assets/fonts/editorial.ttf`, `assets/fonts/bold.ttf`, `assets/fonts/regular.ttf` (la carpeta `assets/fonts/` **no existe** actualmente en el repo).
  - **FFmpeg fallback (`src/video.service.ts:35-39, 180-192`):** cae a `assets/font.ttf` (existente, 335.788 bytes) y, si faltara, a fuentes del sistema (`/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf`, `C:/Windows/Fonts/arialbd.ttf`, `/System/Library/Fonts/Supplemental/Arial Bold.ttf`).

---

### 2.2 Contratos intermedios

#### A. Esquema JSON exacto devuelto por los modelos de IA (`REEL_SCHEMA`, `src/openai.service.ts:82-163`)
En OpenAI se envía como JSON Schema en modo `strict: true` (todas las propiedades son `required`, `additionalProperties: false`). En Gemini se traduce con `toGeminiSchema()` (`src/gemini.service.ts:50-73`) añadiendo `nullable: true` y `propertyOrdering` explícito para forzar que `value_inventory` se genere antes que `clips`.

```json
{
  "property": {
    "type": "string | null",
    "operation": "string | null",
    "price": "number | null",
    "location": "string | null",
    "area_m2": "number | null",
    "rooms": "integer | null",
    "bathrooms": "integer | null"
  },
  "visual_highlights": ["string"],
  "value_inventory": [
    {
      "item": "string",
      "timestamp_sec": "number",
      "hero": "boolean"
    }
  ],
  "visual_style": "editorial_luxury | urban_dynamic | warm_minimal | bold_showcase",
  "hook_variant": "full_centered | clean_reveal_side | quick_flash",
  "music_mood": "luxury_chill | warm_acoustic | upbeat_modern",
  "selected_music_id": "enum de los 12 ids de MUSIC_CATALOG (incluye default_fallback)",
  "music_reason": "string",
  "hook_title": "string",
  "clips": [
    {
      "start_sec": "number",
      "end_sec": "number",
      "importance": "hero | standard",
      "block": "string",
      "room": "string",
      "room_type": "living | kitchen | bedroom | bathroom | exterior | other",
      "continuous_shot": "boolean",
      "ends_on_turn": "boolean",
      "transition_in": "cut | fade | dissolve | smoothleft | slideleft | fadewhite | wipeleft",
      "text_layout": "center_bold | lower_third_left | top_badge | clean_no_text",
      "text_animation": "fade_in | slide_up | staggered",
      "caption": "string",
      "subtitle_detail": "string"
    }
  ],
  "end_card": {
    "headline": "string",
    "details_line": "string",
    "cta": "string"
  }
}
```

#### B. Parseo y validación en runtime (sin Zod ni AJV; validación manual defensiva)
1. **`parseJson()` (`src/openai.service.ts:456-465`):** Elimina cercas markdown ` ```json ... ``` `, recorta desde el primer `{` hasta el último `}` y ejecuta `JSON.parse`. Si falla, lanza `AppError('AI_INVALID', ...)`.
2. **`normalizePlan()` (`src/openai.service.ts:489-611`):**
   - Limpia strings con truncado de longitud (`caption` 60, `subtitle_detail`/`block`/`room`/`item` 40, `hook_title` 80, `end_card.headline` 60, `details_line` 120, `cta` 40, `music_reason` 160, `visual_highlights` máx. 8 ítems de 40 chars).
   - `EMPTY_VALUE` convierte `"null"`, `"N/D"`, `"sin dato"`, `"---"`, etc. en `null` (`src/openai.service.ts:467-476`).
   - `positiveNumber()` extrae el primer token numérico español (`350.000 €` → `350000`, `1.250,50` → `1250.5`, `src/openai.service.ts:478-486`).
   - Recorta `clips` a `MAX_CLIPS * 2` (24) e inventario a `20` ítems.
   - Aplica `verifyFacts()`, `figureMismatches()`, `replaceLocation()`, `rejectServiceAreas()`, `sanitizeArtDirection()`, `sanitizeCopy()` y `sanitizeEndCard()`.
3. **`applyBrandToPlan()` (`src/openai.service.ts:639-669`):** Garantiza `showPrice` y `brand.ctaText`.
4. **`editPlan()` (`src/edit.ts:28-42`):** En automático ejecuta `sanitizeClips()` (`src/clips.ts:179-324`) y vuelve a ejecutar `sanitizeArtDirection()`. En manual ejecuta `manualArtDirection()` (`src/styles.ts:402-424`).

#### C. Contrato hacia Remotion y visor (`ReelProps`, `remotion/types.ts:53-68`)
Traducido por `renderReelWithRemotion()` (`src/remotion.service.ts:278-300`) y `buildPreviewProps()` (`src/reel-props.ts:75-122`):
- `visualStyle: 'editorial_luxury' | 'urban_dynamic' | 'warm_minimal'` (`TemplateId`).
- `hookVariant`, `clips: ReelClip[]` (`src`, `preview?`, `durationInFrames`, `importance`, `transitionIn: 'cut' | 'fade' | 'slide' | 'wipe'`, `layout`, `animation`, `title`, `subtitle`), `brandConfig: ReelBrand`, `musicUrl`, `fonts: { titleUrl, bodyUrl }`, `endCard: { headline, detailsLine, cta, backgroundUrl }`.

---

### 2.3 Salida

| Aspecto | Motor Remotion (`src/remotion.service.ts`) | Motor FFmpeg (`src/video.service.ts`) |
|---|---|---|
| Resolución | `1080×1920` (9:16) (`remotion/timeline.ts:4-5`) | `720×1280` (9:16) (`src/overlays.ts:6-7`) |
| FPS | `30` (`remotion/timeline.ts:3`) | `30` (`src/transitions.ts:3`) |
| Códec vídeo y perfil | H.264 (`codec: 'h264'`), `yuv420p`, `crf: 20`, `x264Preset: 'veryfast'`, `colorSpace: 'bt709'` (`src/remotion.service.ts:342-356`) | `libx264`, `-profile:v main`, `-preset veryfast`, `-crf 20` (modo `segments`) o `-crf 21` (modo `graph`), `yuv420p`, `-video_track_timescale 30000` (`src/video.service.ts:50-61, 562`) |
| Audio final | AAC `48 kHz`, `192 kbps`, normalizado a `−14 LUFS` / `−1.5 dBTP` por `loudnorm` (`src/loudness.ts:76`), o sin pista de audio si no hay música | Inicialmente AAC `128 kbps` (`src/video.service.ts:549`), luego recodificado a AAC `48 kHz`, `192 kbps` por `loudnorm` (`src/loudness.ts:76`), o sin audio |
| Contenedor / streaming | MP4 con `-movflags +faststart` (aplicado en `loudness.ts:78`) | MP4 con `-movflags +faststart` (`src/video.service.ts:564, 577`, `src/loudness.ts:78`) |
| Duración típica | Automático: clips `≤ 38 s` (objetivo prompt 20–25 s) + `3 s` (90 frames) end card − solapes de transición. Manual: clips `≤ 60 s` + `3 s` end card − solapes. | Igual (end card `END_CARD_SEC = 3`, `90 frames`). |

#### Archivos auxiliares generados
- **Temporales del trabajo en `<TMP_ROOT>/<jobId>/`** (eliminados tras `30 min` de inactividad por `cleanupOldJobs()`, `src/server.ts:55, 828-845`):
  - Comunes: `input.<ext>`, `reel.mp4`.
  - Solo OpenAI: `frames/frame_XX.jpg` (borrada inmediatamente tras `analyzeProperty()`, `src/server.ts:240`).
  - Solo modo revisión/editor: `thumbs/f_<ds>.jpg`, `preview-proxy.mp4`, `logo.<ext>` (si el usuario sube uno).
  - Solo Remotion: `rclip_<i>.mp4`, `endcard_bg.jpg`, `props.json`.
  - Solo FFmpeg: `clip_<i>.mp4`, `clip<i>_<j>.txt`, `end_*.txt`, `end_card.mp4`, `piece_<n>_body.mp4`, `piece_<n>_xfade.mp4`, `concat.txt`.
- **Archivo persistente de depuración de Remotion Studio:** `remotion/last-props.json` (sobrescrito en cada render Remotion, `src/remotion.service.ts:26, 305`).
- **Registro de ejecución en `runs/<YYYYMMDD-HHMMSS>_<jobId8>/`** (activo por defecto salvo `RUN_LOG=off`, `src/runlog.ts:19-25, 215-272`): `plan.raw.json`, `plan.json`, `plan.review.json` (si review), `plan.edited.json` (si render manual), `render.json`, `run.json`, `stills/t000.jpg...`, `contact.jpg` (si el glob de FFmpeg tiene éxito) y `reel.mp4` (solo si `RUN_LOG_VIDEO=1|true|on`).

---

## 3. Capa de IA y Prompts actuales

### 3.1 Ubicación de cada prompt
| Prompt / Bloque | Archivo y líneas | Uso |
|---|---|---|
| `BASE_PROMPT` | `src/openai.service.ts:165-221` | Prompt de sistema base para OpenAI (fotogramas) y base de `GEMINI_BASE` (v1) |
| `describeStylesForPrompt()` | `src/styles.ts:436-446` | Bloque dinámico del catálogo de estilos inyectado en `BASE_PROMPT` (`:177`) y `GEMINI_BASE_V2` (`:134`) |
| `musicSection()` + `describeMusicForPrompt()` | `src/openai.service.ts:228-234`, `src/config/musicCatalog.ts:63-76` | Catálogo musical dinámico con estado `[disponible]` / `[no descargada]` añadido al final del prompt de sistema |
| `NOTE_SECURITY_RULE` y `wrapNote()` | `src/note.ts:54-64` | Regla anti prompt-injection (en system) y delimitador `<nota_inmueble>…</nota_inmueble>` (en user) |
| `buildSystemPrompt()` | `src/openai.service.ts:224-251` | Ensambla base + catálogo musical + seguridad + bloque `REGLAS DE MARCA Y DEL USUARIO` |
| `buildJsonFallbackPrompt()` | `src/openai.service.ts:253-258` | Añade `JSON.stringify(REEL_SCHEMA)` al system prompt para la estrategia `chat+json_object` |
| `GEMINI_BASE` (versión `v1`) | `src/gemini.service.ts:76-89` | Adapta `BASE_PROMPT` con 3 `.replace()` a vídeo nativo y concatena `REGLAS DE VÍDEO NATIVO` (A–E) |
| `GEMINI_BASE_V2` (versión `v2`) | `src/gemini.service.ts:98-147` | Prompt alternativo activable con `GEMINI_PROMPT_VERSION=v2` (más corto, centrado en criterio visual y cobertura) |
| `buildGeminiPrompt()` | `src/gemini.service.ts:159-161` | Llama a `buildSystemPrompt(brand, forcedStyle, GEMINI_BASE_V2 \| GEMINI_BASE)` |
| Mensaje de usuario OpenAI | `src/openai.service.ts:309-315, 365-369, 410-414` | Duración + `wrapNote(propertyInfo)` + secuencia alterna de etiquetas `"Fotograma i · t=Xs"` e imágenes base64 |
| Mensaje de usuario Gemini | `src/gemini.service.ts:258-267` | Part 1: `fileData` del vídeo + `videoMetadata.fps`; Part 2: duración + `wrapNote(propertyInfo)` |

### 3.2 Modelos, APIs y parámetros por fase

#### Fase única de análisis (no hay llamadas multi-paso a IA; todo el análisis, selección de cortes y copy se hace en una sola llamada)
1. **Proveedor Gemini (`src/gemini.service.ts:213-346`):**
   - **SDK y APIs:** `@google/genai` (`GoogleGenAI`), Files API (`ai.files.upload`, `ai.files.get`, `ai.files.delete`) y `ai.models.generateContent`.
   - **Modelo:** `process.env.GEMINI_MODEL` o por defecto `gemini-3.8-flash` (`src/gemini.service.ts:24, 221`).
   - **Muestreo de vídeo (`videoMetadata.fps`):** `GEMINI_VIDEO_FPS` si está definida y `> 0`; si no, `2 fps` para vídeos `≤ 90 s` y `1 fps` para vídeos `> 90 s` (`src/gemini.service.ts:166-170`).
   - **Formato de salida:** `responseMimeType: 'application/json'`, `responseSchema: toGeminiSchema(REEL_SCHEMA)` (`src/gemini.service.ts:270-271`).
   - **Razonamiento (`thinkingConfig`):** Solo se envía si `GEMINI_THINKING_LEVEL` es `minimal`, `low`, `medium` o `high`; si está vacía, se omite y el modelo usa su valor por defecto. Si la API responde HTTP 400 mencionando `thinking`, reintenta automáticamente sin `thinkingConfig` (`src/gemini.service.ts:272, 276-285, 359-379`).
   - **Parámetros `temperature`, `topP`, `topK`, `maxOutputTokens`, `mediaResolution`, `seed`:** **No implementado en v1** (no se envían; se usan los valores por defecto del modelo).
2. **Proveedor OpenAI (`src/openai.service.ts:25-26, 274-454`):**
   - **SDK y modelo:** `openai`, modelo fijo `gpt-5.4`. Cliente creado con `organization: null, project: null, timeout: 180_000, maxRetries: 1`.
   - **Pre-chequeo:** `client.models.retrieve('gpt-5.4')` con `timeout: 15_000, maxRetries: 0` (`src/openai.service.ts:281-287`).
   - **Imágenes:** hasta 40 frames JPEG en base64 enviados siempre con `detail: 'low'` (`src/openai.service.ts:368, 413`).
   - **Escalera de compatibilidad (degradación automática solo ante errores 400/404/422 de compatibilidad, `isCompatibilityError()`, `src/openai.service.ts:320-354, 447-454`):**
     1. `responses+reasoning`: `client.responses.create` con `text.format = { type: 'json_schema', name: 'reel_plan', strict: true, schema: REEL_SCHEMA }`, `reasoning: { effort: 'low' }`, `store: false`.
     2. `responses`: igual sin `reasoning`.
     3. `chat+json_schema`: `client.chat.completions.create` con `response_format: { type: 'json_schema', json_schema: { name: 'reel_plan', strict: true, schema: REEL_SCHEMA } }`, sin `reasoning_effort`.
     4. `chat+json_object`: igual con `response_format: { type: 'json_object' }` y esquema embebido en el system prompt (`buildJsonFallbackPrompt()`).
   - **Parámetros `temperature`, `top_p`, `max_output_tokens`/`max_tokens`, `seed`:** **No implementado en v1** (no se envían).

### 3.3 Variables dinámicas inyectadas y comportamiento cuando vienen vacías o nulas
- **`propertyInfo` (nota del inmueble):** Obligatoria (`10–3000` chars). Si faltan datos concretos dentro de la nota (precio, m², hab, baños, ubicación, tipo, operación):
  - El prompt ordena devolver `null` en `property.*` y prohibe inventar cifras (`src/openai.service.ts:171`, `src/gemini.service.ts:146`).
  - `verifyFacts()` (`src/facts.ts:111-165`) sobrescribe a `null` cualquier cifra o ubicación que la IA haya inventado sin respaldo en la nota, y si la nota trae el dato pero la IA dio `null`, lo rellena desde `parsePropertyInfo(note)`.
  - Si `property.price` es nulo o no válido: `runPipeline()` fuerza `brand.showPrice = false` antes de construir el prompt (`src/server.ts:210-213`), y `applyBrandToPlan()` borra cualquier mención de precio en hook, clips y end card (`src/openai.service.ts:646-660`).
  - Si `end_card.details_line` contiene `"sin dato"`, `"N/D"`, `"null"`, `"undefined"`, `"desconocid"` o contradice `property`, se reconstruye con `buildDetailsLine(property)` solo con campos no nulos, o cadena vacía `""` si todos son `null` (`src/openai.service.ts:584-587, 614-629`).
  - Si `hook_title` o `end_card.headline` quedan vacíos (por omisión o por ser borrados al contener cifras inválidas), caen a `fallbackHeadline` (`"<type> en <location>"` omitiendo los nulos) y, si también es vacío, a `'Descubre este inmueble'` (hook) o `'Tu próximo hogar'` (end card) (`src/openai.service.ts:567, 571, 582`).
  - Si `end_card.cta` viene vacío y no hay `brand.ctaText`, cae a `'Pide información por DM'` (`src/openai.service.ts:588`).
- **`videoDuration`:** Inyectado como `videoDuration.toFixed(2)` en el mensaje de usuario; si no se puede determinar en `probeVideo()`, el trabajo falla antes de llamar a la IA (`src/video.service.ts:124-125`).
- **`forcedStyle`:** Si es `null` (`'auto'`), `musicSection()` incluye pistas de los 4 estilos y no se añade regla de estilo forzado. Si tiene un `VisualStyleId`, `musicSection(forcedStyle)` restringe el catálogo musical a ese estilo y `buildSystemPrompt()` añade regla exigiendo `visual_style` exacto (`src/openai.service.ts:228-240`).
- **`brand.agencyName`:** Si está vacío (`""`), no se inyecta la regla de tono de agencia (`src/openai.service.ts:242-243`).
- **`brand.ctaText`:** Si es `null`, no se inyecta regla y la IA redacta el CTA; si tiene texto, el prompt exige usarlo literalmente y `applyBrandToPlan()` lo impone (`src/openai.service.ts:244-245, 665`).
- **`brand.showPrice`:** Siempre inyecta una de dos reglas excluyentes (`PROHIBIDO mostrar el precio` si `false`, o `Precio visible` exigiendo incluirlo en `end_card.details_line` y nunca en los clips si `true`, `src/openai.service.ts:246-249`).

### 3.4 Reglas específicas actuales por estilo visual
Definidas centralmente en `STYLES` (`src/styles.ts:55-126`) y complementadas por `src/reel-props.ts`, `remotion/timeline.ts`, `remotion/fonts.ts`, `remotion/templates/*.tsx` y `src/config/musicCatalog.ts`:

| Regla | `editorial_luxury` | `urban_dynamic` | `warm_minimal` (defecto) | `bold_showcase` |
|---|---|---|---|---|
| **Brief en prompt** | Chalets, áticos y gama alta. Ritmo pausado, cálido y elegante | Alquileres y pisos público joven. Ritmo ágil, color vivo, mayúsculas | Viviendas familiares y luminosas. Ritmo equilibrado, línea vertical | Oportunidades, reformas e inversión. Ritmo directo y contundente |
| **Duración clip (`min–max` s)** | `2.5–4.0 s` (75–120 f) | `1.5–2.8 s` (45–84 f) | `2.0–3.5 s` (60–105 f) | `1.5–2.8 s` (45–84 f) |
| **Máx. hook / estancias secundarias** | Hook `3.0 s` / secundarias: sin tope (`4.0 s`) | Hook `3.0 s` / secundarias: `2.5 s` (75 f) | Hook `3.0 s` / secundarias: `2.5 s` (75 f) | Hook `3.0 s` / secundarias: sin tope (`2.8 s`) |
| **Etalonaje (FFmpeg)** | `contrast=1.05:brightness=0.01:saturation=1.06` + `unsharp` | `contrast=1.08:brightness=0.02:saturation=1.14` + `unsharp` | `contrast=1.04:brightness=0.03:saturation=1.08` + `unsharp` | `contrast=1.07:brightness=0.02:saturation=1.10` + `unsharp` |
| **Etalonaje (Remotion)** | Ignora `style.grade`; usa `PREPROCESS_GRADE` único (`1.05/0.02/1.08`) | Igual (`PREPROCESS_GRADE` único) | Igual (`PREPROCESS_GRADE` único) | Igual (`PREPROCESS_GRADE` único) |
| **Transiciones permitidas (FFmpeg/plan)** | `cut`, `fade`, `dissolve` (default `dissolve`, end `fade`, `0.4 s`) | `cut`, `slideleft` (default `slideleft`, end `cut`, `0.2 s`, máx. `2` animadas nunca seguidas) | `cut`, `fade` (default `fade`, end `fade`, `0.3 s`) | `cut`, `wipeleft`, `fade` (default `wipeleft`, end `cut`, `0.25 s`, máx. `2` animadas nunca seguidas) |
| **Plantilla y transición en Remotion** | `EditorialLuxury`: `fade()` (`12 f`), end `fade` | `UrbanDynamic`: `slide('from-right')` (`8 f`), end `cut` + `ProgressBar` superior | `WarmMinimal`: `fade()` (`9 f`), end `fade` | Mapeado a `UrbanDynamic` (`src/reel-props.ts:14`): `slide('from-right')` (`8 f`), end `cut` + `ProgressBar` |
| **Animación / Mood por defecto** | `fade_in` / `luxury_chill` | `slide_up` / `upbeat_modern` | `fade_in` / `warm_acoustic` | `staggered` / `upbeat_modern` |
| **Ciclo de layouts (`layoutCycle`)** | `center_bold`, `lower_third_left`, `top_badge` | `lower_third_left`, `top_badge`, `center_bold` | `lower_third_left`, `center_bold`, `top_badge` | `center_bold`, `top_badge`, `lower_third_left` |
| **Regla especial de hook** | Ninguna | Ninguna | En `sanitizeArtDirection` (`src/styles.ts:336`), fuerza `out[0].text_layout = 'lower_third_left'` | Ninguna |
| **Mayúsculas en títulos (`uppercaseTitles`)** | `false` | `true` | `false` | `true` |
| **Línea de acento (`accentLine`)** | `false` | `false` | `true` (en FFmpeg barra vertical 3×54 sobre `center_bold`/`top_badge`; en Remotion barra vertical lateral 3 px o línea horizontal sobre `center_bold`) | `false` |
| **Tipografía Remotion (por defecto)** | Playfair Display 600 + Plus Jakarta Sans 400 | Montserrat 800 + Inter 500 | Cormorant Garamond 600 + DM Sans 400 | Comparte `UrbanDynamic` (Montserrat 800 + Inter 500) |
| **Fuentes candidatas FFmpeg** | `fonts/editorial.ttf` → `font.ttf` / `fonts/regular.ttf` → `font.ttf` | `fonts/bold.ttf` → `font.ttf` / `fonts/regular.ttf` → `font.ttf` | `fonts/regular.ttf` → `font.ttf` | `fonts/bold.ttf` → `font.ttf` / `fonts/regular.ttf` → `font.ttf` |
| **Zoom Remotion (`zoomTo`)** | `1.04` (`EditorialLuxury.tsx:57`) | `1.03` (`UrbanDynamic.tsx:47`) | `1.03` (`WarmMinimal.tsx:97`) | `1.03` (vía `UrbanDynamic`) |
| **Velo de EndCard Remotion** | `rgba(16,14,12,0.74)` | `rgba(12,14,18,0.76)` | `rgba(22,18,15,0.72)` | `rgba(12,14,18,0.76)` (vía `UrbanDynamic`) |

---

## 4. Conocimiento técnico valioso que SÍ funciona (NO perder en v2)

### 4.1 Flags exactos de FFmpeg y configuración de renderizado
- **Detección de orientación real en móviles (`probeVideo`, `src/video.service.ts:103-136`):** Consulta `stream_tags=rotate` y `stream_side_data=rotation` (moderno en MP4/MOV de iOS/Android); si `Math.abs(rotation) % 180 === 90`, intercambia `width` y `height` porque FFmpeg autorrota al decodificar.
- **Reencuadre 9:16 con blur de bajo consumo (`baseVideoFilter`, `src/video.service.ts:194-205`):**
  - Vertical: `[0:v]fps=30,scale=W:H:force_original_aspect_ratio=increase,crop=W:H,setsar=1[base]`.
  - Horizontal: divide en `[bgsrc][fgsrc]`; el fondo se escala primero a `180:320`, se aplica `boxblur=10:2` en baja resolución (evita picos de RAM) y se reescala a `W:H`; el primer plano va en `scale=W:-2,setsar=1` centrado con `overlay=(W-w)/2:(H-h)/2`.
- **Protección contra desfase audio/vídeo al final del bruto (`END_PAD`, `src/remotion.service.ts:33, 142`; `src/video.service.ts:280`):** `tpad=stop_mode=clone:stop_duration=2` + `-frames:v <exactFrames>` garantiza que los clips que llegan al final del archivo nunca queden más cortos que lo calculado por la línea de tiempo (cuando `ffprobe` reporta duración de audio ligeramente superior a la de vídeo).
- **Micro-zoom tipo gimbal sin `zoompan` (`zoomFilter`, `src/video.service.ts:212-217, 305-311`):** En FFmpeg usa `scale=w='trunc(720*(z)/2)*2':h=-2:eval=frame,crop=720:1280:(iw-720)/2:(ih-1280)/2,setsar=1` (zoom continuo `1.00 → 1.035`, o punch-in `1.12` durante `0.3 s` en `quick_flash`), mucho más rápido que `zoompan` y con reintento automático sin zoom si una versión antigua de FFmpeg lo rechaza.
- **Parámetros uniformes de codificación para concat sin recodificar (`encodeArgs`, `src/video.service.ts:50-61`):**
  `-r 30 -pix_fmt yuv420p -c:v libx264 -profile:v main -preset veryfast -crf 20 -threads 2 -video_track_timescale 30000`.
  Todos los segmentos y piezas xfade comparten exactamente `timescale 30000` (`settb=1/30000`) y códec para que el montaje final `segments` pueda usar `-f concat -safe 0 -c:v copy` (`src/video.service.ts:465-467, 571-579`), bajando el pico de RAM de `~430 MB` (`graph`) a `~215 MB` (`segments`).
- **Cuantización de transiciones a frames enteros (`planTimeline`, `src/transitions.ts:30-50`; `transitionFrames`, `remotion/timeline.ts:33-42`):** Las transiciones se redondean a fotogramas enteros y se acotan a `Math.floor(shortest / 3)` para impedir deriva de offsets y asegurar que cada segmento conserve al menos un tramo propio.
- **Preprocesado FFmpeg para Remotion (`preprocessClip`, `src/remotion.service.ts:132-150`):** Recorta cada plano a `1080×1920`, `crf 18`, sin audio (`-an`), con `-ss` antes de `-i` y `-t (duration + 0.2)` + `-frames:v clipFrames(clip)`.
- **Ajustes de memoria y color de Remotion (`src/remotion.service.ts:338-360`):**
  `codec: 'h264'`, `pixelFormat: 'yuv420p'`, `crf: 20`, `x264Preset: 'veryfast'`, `colorSpace: 'bt709'` (evita `yuvj420p` de rango completo incompatible con móviles/redes), `disallowParallelEncoding: true`, `offthreadVideoCacheSizeInBytes: 64 * 1024 * 1024`, `offthreadVideoThreads: 1`, `concurrency: effectiveConcurrency()`.
- **Detección de RAM real en Docker (`availableMemoryBytes`, `src/remotion.service.ts:38-48`):** Lee `/sys/fs/cgroup/memory.max` (cgroup v2) y `/sys/fs/cgroup/memory/memory.limit_in_bytes` (cgroup v1) antes de caer a `os.totalmem()`, y calcula `effectiveConcurrency()` descontando `1.4 GB` base + `0.4 GB` por pestaña de Chrome (`src/remotion.service.ts:172-181`).
- **Normalización de sonoridad en 2 pasadas (`src/loudness.ts:18, 52-83`):**
  - Pasada 1: `-af loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json -f null -`.
  - Pasada 2: `loudnorm=...:measured_I=...:measured_TP=...:measured_LRA=...:measured_thresh=...:offset=...:linear=true:print_format=summary,aresample=48000` (revierte el sobremuestreo interno a 192 kHz de `loudnorm`), `-c:v copy`, `-c:a aac -b:a 192k`, `-shortest`, `-movflags +faststart`.
  - Objetivo `TP=-1.5 dBTP` intencionadamente conservador para que tras la codificación AAC el pico real quede `≤ −1 dBTP`.
- **Música en bucle con fade-out sincronizado al final del reel:**
  - En FFmpeg: `-stream_loop -1`, `afade=t=in:st=0:d=0.5,afade=t=out:st=<finalDuration-1.2>:d=1.2` (`src/video.service.ts:29-30, 548, 552`).
  - En Remotion: `<Audio loop loopVolumeCurveBehavior="extend" ... />` fuera de `<TransitionSeries>` para que la curva de fade-out (1,2 s) se evalúe en fotogramas globales y llegue a 0 en el último frame aunque la pista se repita (`remotion/components/common.tsx:176-199`).
- **Proxy ligero para el visor del editor (`makePreviewProxy`, `src/proxy.ts:22-51`):** Escala el lado corto a `540 px` sin ampliar nunca (`scale='if(gt(iw,ih),-2,min(540,iw))':'if(gt(iw,ih),min(540,ih),-2)'`), `-c:v libx264 -preset ultrafast -crf 28 -g 15 -keyint_min 15 -sc_threshold 0 -pix_fmt yuv420p -an -movflags +faststart`. Los keyframes cada 0,5 s permiten seeking instantáneo en el navegador.
- **Escapado seguro de `drawtext` en Windows y Linux (`src/overlays.ts:16-22, 145-149, 206-227`):** Escribe cada línea en un `.txt` UTF-8 y usa `textfile=` con `expansion=none` (evita interpretación de `%` y problemas de comillas/saltos), convirtiendo `\` a `/` y escapando `:`, `'` y `%`.
- **Velos degradados baratos en FFmpeg (`veil`, `src/overlays.ts:120-134`):** 40 bandas de `drawbox` con alfa calculado por función matemática (seno en `center_bold`, rampa descendente en `top_badge`, ascendente en `lower_third_left`) y activación escalonada con `enable='gte(t,...)'`, evitando `geq` o PNGs externos.
- **Auditoría en una pasada (`auditReel`, `src/audit.ts:47-50`):** `-vf scale=360:-2,blackdetect=d=0.3:pix_th=0.10,freezedetect=n=-60dB:d=1.5` + `-af ebur128=peak=true -f null -`.

### 4.2 Safe zones, tipografía, tiempos de lectura y animaciones/transiciones
- **Safe zones para Reels/TikTok:**
  - **Remotion (`1080×1920`, `remotion/timeline.ts:27-30`, `remotion/components/common.tsx:258-269`):** `SAFE = { top: 250, bottom: 480, left: 80, right: 150 }` (13,02 % arriba, 25 % abajo, 7,41 % izquierda, 13,89 % derecha — reflejados idénticamente en el overlay `.safe-zones` del editor en `public/index.html:290-297`). `LOWER_THIRD = { bottom: 490, right: 150 }`. `top_badge` se coloca a la derecha (`top: 360`, `right: 150`, `left: 200` reservando `LOGO_COLUMN = 120` para no chocar con `BrandLogo` en `top: 150, left: 80, maxWidth: 260, maxHeight: 96`). `CENTER_MAX_WIDTH = 840`.
  - **FFmpeg (`720×1280`, `src/overlays.ts:13, 90-100`, `src/video.service.ts:220-222`):** `SAFE = { top: 179 (14%), bottom: 973 (76%), left: 48, rightUi: 110 }`. `LEFT_X = 70`, `TOP_BADGE_Y = 220`, `LOWER_THIRD_BOTTOM = 947`, `CLIP_LOGO = { maxW: 140, maxH: 100, x: 40, y: 110 }`, `END_LOGO = { maxW: 240, maxH: 160, centerY: 260 }`.
- **Tamaños de fuente y ajuste automático para evitar cortes feos:**
  - **Remotion (`remotion/components/common.tsx:277-310`, `remotion/components/EndCard.tsx:15-17, 115-122`):**
    - `fitTwoLines()` parte titulares centrados en máximo 2 líneas equilibradas por palabras con `white-space: nowrap` (impide crear 3.ª línea) y reduce `fontSize` según `charEm` calibrado por fuente: `EditorialLuxury` (`base: 86, min: 60, charEm: 0.56`, no centrado `76`, subtítulo `34`), `UrbanDynamic` (`base: 96, min: 60, charEm: 0.68`, no centrado `84`, píldora subtítulo `38`), `WarmMinimal` (`base: 92, min: 64, charEm: 0.50`, no centrado `74`, subtítulo `36`).
    - `EndCard`: headline `80 px`, details `44 px` con cada segmento entre `·` en `<span style={{ whiteSpace: 'nowrap' }}>` (nunca rompe `"2 baños"`), CTA `ctaFontSize()` (`base: 48`, reduce hasta `30 px` si supera 28 chars, `whiteSpace: 'nowrap'`).
    - Carga de fuentes `FontFace` con rango `weight: '100 900'` (`remotion/components/common.tsx:37`) para impedir negritas sintéticas (faux-bold) de Chromium, reteniendo el render con `delayRender`/`continueRender`.
  - **FFmpeg (`src/overlays.ts:24-57, 90-95, 105-108`, `src/video.service.ts:323-329, 367-370`):** `wrapText()` usa un carácter `GLUE` (`\u0001`) para no separar números de teléfono (`600 000 000`), cifras de sus unidades (`3 hab`, `450.000 €`, `120 m²`) ni dejar `"·"` a principio de línea. `fitFont()` estima `0.6 em` por carácter con mínimo `24 px` (`center_bold` 56/36, `lower_third_left` 50/32, `top_badge` 46/30; end card 56/40/44).
- **Tiempos de lectura dinámicos (cálculo de duración mínima por nº de palabras/caracteres):** **No implementado en v1** (se controla indirectamente mediante topes fijos de palabras: hook ≤ 4, título ≤ 5, subtítulo ≤ 4 en `src/copy.ts:8-11`, y duraciones mínimas fijas por estilo).
- **Animaciones y legibilidad:**
  - **Scroll-stop en hook (`remotion/components/Reel.tsx:68-81`):** `HOOK_ENTER_FRAMES = 11` (≈ 0,37 s) comprime la entrada del clip 0 para que sea legible desde el primer segundo, con `overshootClamping: true` en `UrbanDynamic`.
  - **Scrims y contraste (`remotion/components/common.tsx:211-249`):** `scrimFor()` aplica degradados específicos por layout (`normal` y `strong`) y `STRONG_TEXT_SHADOW` sobre paredes/techos blancos. `visibleBrandColor()` cambia a `accentColor` si `luminance(primaryColor) < 0.04`; `readableOn()` elige `#14110F` o `#FFFFFF` sobre el botón CTA/píldora según umbral `0.45`.
  - **EndCard animada en Remotion (`remotion/components/EndCard.tsx:29-36`):** Fondo de fotograma `hero` con `blur(18px)` y zoom-out `1.14 → 1.08` (frames 0–20), logo spring (frame 0), headline spring (delay 6), divisor creciendo `0 → 160 px` (frames 10–30), details spring (delay 18), CTA spring pop (delay 34). `PersistentLogo` hace fade-out de 12 frames justo antes de entrar la end card (`remotion/components/Reel.tsx:84-94`).
  - **Pre-montaje en visor (`remotion/components/Reel.tsx:10, 38`):** `premountFor={45}` (1,5 s) solo en modo preview evita tirones al cambiar entre clips en `<Html5Video>`.

### 4.3 Reglas de negocio y casos borde manejados
- **Protección frente a alucinaciones de datos (`src/facts.ts:111-206`):** La nota del comercial prevalece siempre sobre la IA y sobre el audio hablado. Soporta múltiples cifras candidatas en la nota (p. ej. m² construidos y parcela; `2 baños y 1 aseo` acepta 2, 1 o su suma 3), tolerancias (`±0,5` m², `±1 €` o `0,5 %`), y comparación de ubicaciones por partes (`"Vilanova i la Geltrú, Barcelona"`).
- **Protección contra prompt injection (`src/note.ts:15-64`):** Normalización NFKC, eliminación de caracteres invisibles/bidi/control, neutralización de delimitadores (`"""`, bloques de código, etiquetas XML/HTML y prefijos `system:`/`assistant:`), aislamiento en `<nota_inmueble>` y detección informativa de frases sospechosas.
- **Control determinista de ritmo y narrativa (`src/clips.ts:179-518`, `src/styles.ts:215-395`, `src/rooms.ts`):**
  - Invierte `end < start`, descarta clips con `start >= duration - 0.75`, recorta `0.4 s` finales si `ends_on_turn` (alargando hacia atrás si falta duración), limita solapes a `0.3 s` y descarta clips `< 1.5 s`.
  - Fusiona huecos cronológicos `≤ 1.2 s` (salvo el hook), resuelve jump cuts en la misma estancia `< 3 s` (`removeJumpCuts()`), aplica topes globales por `room_type` (`living: 2`, `kitchen: 1`, `bathroom: 1`, `bedroom` y `other`: `1` por estancia distinta, `exterior`: sin tope), limita el salón-comedor al `30 %` del metraje (`limitMainRoomShare()`) y las rachas cercanas (`< 8 s`) en la misma estancia a `5.5 s` (`limitSameRoom()`).
  - Rescata atractivos `hero` del `value_inventory` omitidos en los clips insertándolos al final de su bloque cronológicamente más cercano (`insertionIndex()`), sin rescatar secundarios (`omitted`).
  - Acorta/descarta desde el final si supera `38 s`, protegiendo timestamps cubiertos del inventario.
  - Fallback uniforme (`fallbackClips()`) si quedan `< 3` clips (o `< 1` en vídeos `< 8 s`).
  - Balanceo de planos limpios (`balanceCleanShots()`): `1–2` en reels cortos, `2` desde 7 clips, máx. `3` desde 10; garantiza al menos 1 limpio `hero`, prohíbe dos textos seguidos sobre la misma estancia, prohíbe dos `clean_no_text` consecutivos, prohíbe 3 layouts iguales seguidos y limita a `3.0 s` un plano limpio inmediatamente posterior al hook.
- **Quality Gate determinista (`src/rooms.ts:93-124`, `src/clips.ts:535-552`):** Rechaza rellanos, portales, galerías, lavaderos, pasillos, cuartos técnicos, garajes y trasteros tanto en `clips` como en `value_inventory`, con dos excepciones: que la nota del cliente los mencione (`briefingAllows()`) o que sean `"galería acristalada"` / `"patio interior"` marcados como `hero` (`heroServiceException()`).
- **Reglas deterministas de copy (`src/copy.ts:8-222`):** Recorta palabras sin dejar preposiciones/artículos colgando (`limitWords()`), elimina precio fuera de end card (`mentionsPrice()`), descarta clichés de portal (`PORTAL_PATTERNS`), descarta menciones de atributos fuera de cámara (`parking`, `garaje`, `trastero`, `jardín`, `ascensor`) si no constan como visibles, elimina repetición de palabras entre título y subtítulo y elimina repetición de ciudad o sustantivos emotivos (`EMOTIVE_NOUNS`) entre los 3 últimos clips y la end card.
- **Contraste y marca (`src/brand.ts:112-116`):** Verifica WCAG simplificado (`contrastRatio >= 3`) entre `primaryColor` y `accentColor`, sustituyendo `accentColor` si es ilegible.
- **Casos borde explícitamente No implementados en v1:**
  - Múltiples archivos de vídeo o fotografías fijas como entrada.
  - Sincronización de cortes con el ritmo/BPM de la música (`bpm` existe en `musicCatalog.ts` solo como metadato descriptivo para el prompt y la UI).
  - Tonemapping explícito para vídeos HDR 10-bit (HLG/Dolby Vision de móviles).
  - Estabilización de vídeo por software (`vidstab`).
  - Detección automática en código de caras, personas, reflejos o desenfoque (delegado únicamente al criterio del LLM).
  - Persistencia de trabajos/sesiones ante reinicios del servidor o escalado multi-proceso.

---

## 5. Deuda técnica, acoplamientos y puntos frágiles

### 5.1 Mezcla de responsabilidades y acoplamientos
- **Monolito en `src/openai.service.ts` (691 líneas):** Mezcla el cliente HTTP de OpenAI, el prompt editorial compartido (`BASE_PROMPT`), el esquema JSON compartido (`REEL_SCHEMA`), la construcción de prompts de marca (`buildSystemPrompt`), el pipeline de normalización de planes (`normalizePlan`), `applyBrandToPlan`, `buildDetailsLine` y `AppError`. Por ello `src/gemini.service.ts`, `src/demo.service.ts`, `src/review.ts`, `src/facts.ts` y `src/server.ts` importan directamente desde `openai.service.ts`.
- **Orquestación acoplada a HTTP en `src/server.ts` (902 líneas):** Conviven en un solo archivo las rutas Express, middlewares, el almacenamiento en memoria de trabajos (`jobs`), la cola global (`pipelineQueue`), el ciclo de vida de análisis (`runPipeline`), el ciclo de render/postprocesado (`renderStage`), el servidor de assets loopback para Chrome (`/render-assets`) y la limpieza de `/tmp`.
- **Frontend monolítico (`public/index.html`, 1466 líneas):** HTML, CSS, validación de formulario, polling, gestión completa del estado del editor, lógica de acordeón y puente hacia `ReelPreview` están embebidos en un único archivo sin tipado ni separación modular.
- **Duplicación de lógica entre backend y Remotion:**
  - `luminance()` está implementada por duplicado en `src/brand.ts:48-54` y `remotion/components/common.tsx:201-208`.
  - La detección de precio está duplicada: `mentionsPrice()` (`src/copy.ts:15-26`) vs `guardPrice()` (`remotion/components/common.tsx:60-67`, que solo busca `/€|\beur(os)?\b/i` y no detecta la cifra numérica sola).
  - La detección de superficie en `applyEndCardToggles()` (`src/endcard.ts:47`: `/\d\s*(m²|m2|metros)/i`) duplica parcialmente `AREA_RE` (`src/facts.ts:24`, que también incluye `mts`).

### 5.2 Divergencias entre motores y reglas rotas silenciosamente
- **Etalonaje por estilo ignorado en Remotion:** `src/remotion.service.ts:28, 142` aplica siempre `PREPROCESS_GRADE = 'eq=contrast=1.05:brightness=0.02:saturation=1.08,unsharp=5:5:0.4:5:5:0.0'` independientemente del estilo, ignorando `style.grade` y `gradeFilter()` definidos en `src/styles.ts:60, 77, 95, 113, 136-138` (que solo usa el motor FFmpeg).
- **Hook y `hook_variant` incoherentes entre prompt, FFmpeg y Remotion:**
  - El prompt describe `clean_reveal_side` como `"plano limpio 0.5 s y el titular entra por el lateral"` (`src/openai.service.ts:178`, `src/gemini.service.ts:135`). FFmpeg aplica `delay: 0.5` (`src/video.service.ts:241`), pero Remotion fija `delay: 0` (`remotion/components/Reel.tsx:78`).
  - En `quick_flash`, FFmpeg retrasa el título `0.3 s` hasta que termina el punch-in (`src/video.service.ts:243`), mientras Remotion muestra el título desde el frame 0 durante el punch-in (`remotion/components/Reel.tsx:79`).
  - FFmpeg (`src/video.service.ts:238-244`) **ignora por completo `clip[0].text_layout`**: sobreescribe el layout a `lower_third_left` solo para `clean_reveal_side` y a `center_bold` para `full_centered` y `quick_flash`. Esto anula tanto la regla `warm_minimal → lower_third_left` (`src/styles.ts:336`) como cualquier edición manual de layout en el clip 0 hecha en el editor.
- **Doble ejecución destructiva de `sanitizeArtDirection()`:** `normalizePlan()` (`src/openai.service.ts:561-564`) invoca `sanitizeArtDirection()` **sin** `keepText: true`, borrando `caption` y `subtitle_detail` de cualquier clip marcado como `clean_no_text` (`src/styles.ts:380-387`). Cuando posteriormente `buildReview()` (`src/review.ts:85`) llama a `editPlan(plan, duration, false, true)` con `keepText = true` para que el editor conserve los textos de planos limpios, los textos de los clips que ya eran limpios en la primera pasada ya fueron borrados.
- **`bold_showcase` incompleto:** En Remotion se mapea a `urban_dynamic` (`src/reel-props.ts:13-16`), por lo que nunca renderiza `wipeleft` ni `fade`, sino `slide('from-right')`. Además, en `src/styles.ts:111-112` el comentario afirma que comparte límites de ritmo con `urban_dynamic`, pero omite `secondaryMax: 2.5`.
- **Transiciones y animaciones parcialmente ignoradas en Remotion:** Las tres plantillas (`EditorialLuxury.tsx:115`, `UrbanDynamic.tsx:115`, `WarmMinimal.tsx:125`) ignoran el tipo exacto de `clip.transitionIn` cuando no es `'cut'` y aplican una presentación fija por plantilla (`fade()` o `slide()`). En `EditorialLuxury.tsx:47`, `fade_in` y `slide_up` producen exactamente la misma animación.
- **`forcedStyle` aplicado tarde en OpenAI y Gemini:** En `src/openai.service.ts:333-334` y `src/gemini.service.ts:297-298`, `normalizePlan()` corre con `r.visual_style` (lo que devolvió la IA) antes de sobreescribir `normalized.visual_style = forcedStyle`, y no ajusta `selected_music_id` (a diferencia del modo demo en `src/server.ts:245-249`, dependiendo del fallback posterior de `resolveMusicFile()`).

### 5.3 Fallos silenciosos, manejo de errores y puntos frágiles
- **Avisos perdidos en la revisión y en el plan:**
  - `plan.warnings` (cifras corregidas contra la nota en `normalizePlan()`) no se añaden al array `warnings` pasado a `buildReview()` (`src/server.ts:266`), por lo que el editor no avisa de datos corregidos hasta después de renderizar (`src/server.ts:398`).
  - Los `warnings` devueltos por `sanitizeCopy()` y `sanitizeEndCard()` (`src/openai.service.ts:570, 580, 667`) nunca se agregan a `plan.warnings`; solo se imprimen con `console.warn`.
- **Bundle precompilado de Remotion silenciosamente obsoleto:** `getBundle()` (`src/remotion.service.ts:190-191`) prioriza `build/remotion-bundle/index.html` si existe en disco (y actualmente existe en el repo). Cualquier cambio local en `remotion/` queda ignorado en el render de servidor hasta recompilar manualmente con `npm run remotion:bundle` o borrar la carpeta.
- **Hot-reload incompleto de `.env`:** Aunque `src/env.ts:5-7` vigila `.env` en caliente, las variables `PORT` (`src/server.ts:51`), `DEMO_MODE` (`src/server.ts:57`), `GEMINI_FILE_TIMEOUT_MS` (`src/gemini.service.ts:26`), `REEL_TRANSITIONS` (`src/video.service.ts:46`), `REMOTION_BUNDLE_DIR` (`src/remotion.service.ts:184`), `ALLOWED_ORIGINS` y `TRUST_PROXY` (`src/server.ts:463-464`) se evalúan una sola vez al arrancar el proceso.
- **Precio sin símbolo de moneda descartado antes de la IA:** `runPipeline()` (`src/server.ts:210-213`) usa `parsePropertyInfo()` (`src/facts.ts:25-28`), que solo reconoce precios acompañados de `€`, `eur` o `euros`. Si la nota dice `"precio 350.000"`, `showPrice` se fuerza a `false` antes del prompt y `verifyFacts()` elimina cualquier precio que extraiga la IA.
- **Desajuste de contraste y logo en `/api/render` y Remotion:**
  - `validateRenderRequest()` (`src/review.ts:209-214`) sobrescribe `brand.primaryColor` con el `accentColor` del editor sin re-ejecutar el chequeo de contraste de `src/brand.ts:112-116`; en el motor FFmpeg (`renderEndCard()`), `primaryColor` es el fondo completo de la end card, lo que puede dejar texto ilegible si el usuario elige un color claro con `accentColor: #FFFFFF`.
  - `remotion.service.ts:277` calcula `logoUsed = Boolean(brand.logoPath)` sin comprobar `existsSync()` (a diferencia de `video.service.ts:520`), y para logos de marca Chrome solicita `/render-assets/brand/logo` (`src/server.ts:498-505`), que re-lee `brand.json` en disco en vez de servir el `brand.logoPath` del job.
- **Estado 100 % en memoria:** `jobs` (`src/server.ts:135`) y los contadores de `rateLimit` (`src/security.ts:67`) viven en RAM. Un reinicio pierde todos los trabajos, enlaces de descarga y sesiones de edición. No existe cancelación de trabajos en curso desde el cliente.
- **Errores técnicos de FFmpeg colapsados:** `failJob()` (`src/server.ts:294-297`) convierte cualquier `Error` no `AppError` (incluidos fallos de `probeVideo`, `extractFrames` o `ffmpeg`) en `PROCESSING_ERROR` con el mensaje fijo `"No se pudo procesar el vídeo. Comprueba que el archivo no esté dañado."`.
- **Hoja de contactos frágil en Windows:** `extractStills()` (`src/runlog.ts:154-161`) invoca FFmpeg con `-pattern_type glob -i t*.jpg`, opción no soportada en muchas compilaciones Windows de FFmpeg; el error se traga en `catch {}`.
- **Texto fijo obsoleto en la UI:** `public/index.html:403` muestra `"Vista previa vertical 720×1280."` incluso cuando el motor activo es Remotion (`1080×1920`).

### 5.4 Código muerto y artefactos sin uso
- `readdirSync` importado y no utilizado en `src/video.service.ts:4`.
- `RoomKind` y `roomKind()` exportados y no llamados en todo el repositorio (`src/rooms.ts:26-33`).
- `runPath()` exportado en `src/runlog.ts:285-288` y nunca importado (`scripts/compare-runs.ts` implementa su propio `resolveRun()`).
- `clipStartFrames()` exportado en `remotion/timeline.ts:83-85` y reexportado en `preview/index.tsx:168`, sin consumidores.
- Valores `'smoothleft'` y `'fadewhite'` en `TRANSITIONS` (`src/styles.ts:10`): enviados en el enum de `REEL_SCHEMA` al LLM, pero no aceptados en `STYLES[*].transitions`, por lo que siempre son sustituidos por `defaultTransition`.
- Valor `'wipe'` en `ReelTransition` (`remotion/types.ts:4`): nunca devuelto por `transitionFor()` ni manejado por las plantillas.
- `IMPORTANCE_DURATION`, `CONTINUOUS_MAX_SEC` (`src/clips.ts:23-26, 31`) inalcanzables en producción porque `editPlan()` (`src/edit.ts:40`) siempre pasa `durations: style.clipDuration`; `TOTAL_DURATION.min` (`16`, `src/clips.ts:39`) nunca se lee en código.
- `brand.watermark` declarado en `BrandConfig` (`src/brand.ts:20`), pero no leído en `loadBrandConfig()`.
- Directorios esperados en código pero ausentes en el repositorio: `assets/music/` y `assets/fonts/`.
- 20 archivos `*.bundle` de git en la raíz del proyecto (`env-fix.bundle`, `fase0-medicion.bundle`, ..., `room-type-y-limpios.bundle`).

### 5.5 Inconsistencias de nombres
- **`primaryColor` vs `accentColor`:** En `brand.json` y `src/brand.ts`, `primaryColor` es el color principal de marca y `accentColor` el color secundario/texto. En el editor (`public/index.html:497`, `src/review.ts:208-214`, `src/reel-props.ts:57`), el control se denomina `"Color de acento"` (`options.accentColor`), pero sobrescribe `brand.primaryColor`.
- **Nombres de campos entre `ReelPlan` y `ReelProps`:**
  - `caption` → `title` (`src/reel-props.ts:28`)
  - `subtitle_detail` → `subtitle` (`src/reel-props.ts:29`)
  - `text_layout` → `layout`, `text_animation` → `animation`, `transition_in` → `transitionIn` (`src/remotion.service.ts:265-267`)
  - `details_line` → `detailsLine` (`src/remotion.service.ts:296`)
  - `visual_style` (`VisualStyleId`, 4 valores) → `visualStyle` en `ReelProps` tipado como `TemplateId` (3 valores).
- **Nombre de la nota del inmueble:** `propertyInfo` en HTTP/frontend/servicios (`src/server.ts`, `public/index.html`), `note` en `run.json`, `bench/cases.json`, `src/facts.ts` y `src/note.ts`, y `briefing` en `normalizePlan()`, `rejectServiceAreas()` y `briefingAllows()`.
- **`art.engine` sobrecargado:** En `RenderResult` (`src/video.service.ts:490, 592`) `art.engine` vale `'segments' | 'graph'` (el sub-motor de transiciones FFmpeg), pero `src/server.ts:416` lo sobreescribe en `JobSummary.art.engine` con `'ffmpeg' | 'remotion'`.
- **`edit_mode` divergente:** `run.json` registra `'review' | 'auto' | 'manual'` (`src/server.ts:260, 323`), mientras `JobSummary.edit_mode` solo declara `'auto' | 'manual'` (`src/server.ts:92`).
- **Tope anti-monotonía contradictorio:** `BASE_PROMPT` (`src/openai.service.ts:189`) indica `"máximo 120 fotogramas (4 s) acumulados en la MISMA estancia"`, mientras `src/clips.ts:43` implementa `SAME_ROOM_MAX_SEC = 5.5` (165 fotogramas).
- **Descripción desactualizada:** `package.json:5` describe el proyecto como `"FFmpeg y gpt-5.4 (BYOK)"`, sin reflejar Gemini ni Remotion.

---

## 6. Dependencias y entorno actual

### 6.1 Runtime y librerías (`package.json` y `package-lock.json`)
- **Node.js:** `>=20` (`package.json:21-23`; imagen Docker `node:20-slim` en `Dockerfile:2, 16`).

#### Dependencias de producción (`dependencies`)
| Paquete | Rango (`package.json`) | Versión exacta (`package-lock.json`) | Rol |
|---|---|---|---|
| `@google/genai` | `^3.7.0` | `3.7.0` | Cliente oficial Gemini (Files API + `generateContent`) |
| `openai` | `^7.65.0` | `7.65.0` | Cliente oficial OpenAI (`responses` + `chat.completions`) |
| `remotion` | `4.0.548` | `4.0.548` | Core de composiciones React de vídeo |
| `@remotion/bundler` | `4.0.548` | `4.0.548` | Compilación Webpack de `remotion/index.ts` en caliente |
| `@remotion/renderer` | `4.0.548` | `4.0.548` | `selectComposition`, `renderMedia`, `ensureBrowser` |
| `@remotion/player` | `4.0.548` | `4.0.548` | Reproductor embebido en el visor del editor (`preview/index.tsx`) |
| `@remotion/transitions` | `4.0.548` | `4.0.548` | `TransitionSeries`, `fade`, `slide` |
| `react` / `react-dom` | `^19.2.0` | `19.2.9` | Renderizado de plantillas Remotion y visor |
| `express` | `^5.1.0` | `5.3.0` | Servidor HTTP y API REST |
| `multer` | `^2.0.2` | `2.5.0` | Subida `multipart/form-data` (vídeos y logos) |
| `cors` | `^2.8.5` | `2.8.6` | Gestión de orígenes permitidos |
| `tsx` | `^4.20.0` | `4.23.15` | Ejecución directa de TypeScript en desarrollo, producción y scripts |

#### Dependencias de desarrollo (`devDependencies`)
| Paquete | Rango (`package.json`) | Versión exacta (`package-lock.json`) |
|---|---|---|
| `@remotion/cli` | `4.0.548` | `4.0.548` |
| `esbuild` | `0.28.2` | `0.28.2` |
| `typescript` | `^5.9.0` | `5.9.3` |
| `@types/node` | `^20.19.0` | `20.19.43` |
| `@types/express` | `^5.0.3` | `5.0.6` |
| `@types/multer` | `^2.0.0` | `2.3.0` |
| `@types/cors` | `^2.8.19` | `2.8.19` |
| `@types/react` / `@types/react-dom` | `^19.3.3` / `^19.3.0` | `19.3.3` / `19.3.0` |

### 6.2 Binarios y librerías del sistema requeridos
- **`ffmpeg` y `ffprobe` en `PATH`** (obligatorios; verificados al arranque en `src/server.ts:885-887` y `src/video.service.ts:170-178`). Necesitan soporte para `libx264`, `aac`, `drawtext` (libfreetype), `xfade`, `loudnorm`, `blackdetect`, `freezedetect`, `ebur128` y `ssim` (en `scripts/compare-runs.ts`).
- **Chrome Headless Shell** (requerido solo si `RENDER_ENGINE=remotion`): descargado por `@remotion/renderer` (`ensureBrowser()` en `Dockerfile:36`) o especificado en `REMOTION_BROWSER_EXECUTABLE`. En Linux (`Dockerfile:26-28`) requiere `libnss3`, `libdbus-1-3`, `libatk1.0-0`, `libgbm1`, `libasound2`, `libxrandr2`, `libxkbcommon0`, `libxfixes3`, `libxcomposite1`, `libxdamage1`, `libatk-bridge2.0-0`, `libpango-1.0-0`, `libcairo2`, `libcups2` y al menos `2 GB` de RAM.
- **`fonts-dejavu-core`** (en Linux `Dockerfile:24`): fuente de respaldo para `drawtext` si falta `assets/font.ttf`.
- **`git`** (opcional): invocado por `RunRecorder` (`src/runlog.ts:124-132`) para anotar el hash de commit en `run.json`.

### 6.3 Variables de entorno
| Variable | Dónde se lee | Valor por defecto | Hot-reload `.env` | Propósito |
|---|---|---|---|---|
| `PORT` | `src/server.ts:51` | `3000` | No | Puerto HTTP del servidor |
| `NODE_ENV` | `src/server.ts:873`, `Dockerfile:46` | — | Sí | Aviso si corre en producción sin `APP_API_KEY` |
| `RENDER` | `src/security.ts:31`, `src/server.ts:873` | — | Sí | Detecta despliegue en Render (`trust proxy = 1` y aviso auth) |
| `AI_PROVIDER` | `src/gemini.service.ts:36` | `gemini` si hay `GEMINI_API_KEY`; si no `openai` | Sí | Selecciona proveedor (`gemini` \| `openai`) |
| `GEMINI_API_KEY` | `src/gemini.service.ts:35, 219` | `""` | Sí | Clave de API de Google Gemini |
| `GEMINI_MODEL` | `src/gemini.service.ts:37, 221` | `gemini-3.8-flash` | Sí | Modelo Gemini |
| `GEMINI_VIDEO_FPS` | `src/gemini.service.ts:167` | `2` (≤90 s) / `1` (>90 s) | Sí | FPS de muestreo del vídeo en Gemini |
| `GEMINI_FILE_TIMEOUT_MS` | `src/gemini.service.ts:26` | `180000` | No | Tiempo máximo esperando estado `ACTIVE` en Gemini Files |
| `GEMINI_THINKING_LEVEL` | `src/gemini.service.ts:367` | Vacío (defecto del modelo) | Sí | `minimal` \| `low` \| `medium` \| `high` |
| `GEMINI_PROMPT_VERSION` | `src/gemini.service.ts:153` | `v1` | Sí | Versión de prompt de Gemini (`v1` \| `v2`) |
| `GEMINI_BASE_URL` | `src/gemini.service.ts:223` | — | Sí | URL base alternativa para mocks/pruebas |
| `RENDER_ENGINE` | `src/remotion.service.ts:58` | `ffmpeg` | Sí | Motor de render (`remotion` \| `ffmpeg`) |
| `RENDER_TIMEOUT_MS` | `src/remotion.service.ts:206` | `600000` (mín. `30000`) | Sí | Timeout total del render Remotion antes de caer a FFmpeg |
| `REMOTION_CONCURRENCY` | `src/remotion.service.ts:173` | `1` | Sí | Pestañas paralelas de Chrome (acotado por CPU y RAM) |
| `REMOTION_BROWSER_EXECUTABLE` | `src/remotion.service.ts:311` | `null` | Sí | Ruta a ejecutable Chrome Headless Shell |
| `REMOTION_BUNDLE_DIR` | `src/remotion.service.ts:184` | `build/remotion-bundle` | No | Carpeta del bundle precompilado de Remotion |
| `REMOTION_LICENSE_KEY` | `src/remotion.service.ts:357` | `null` | Sí | Clave de licencia Remotion |
| `REEL_TRANSITIONS` | `src/video.service.ts:46` | `segments` | No | Sub-motor FFmpeg (`segments` \| `graph`) |
| `DEMO_MODE` | `src/server.ts:57` | Activo (`!== 'false'`) | No | Habilita/deshabilita modo demo sin IA |
| `APP_API_KEY` | `src/security.ts:39, 53`, `scripts/bench.ts:50` | `""` (desactivada) | Sí | Clave interna para `/api/process`, `/api/analyze`, `/api/render`, `/api/check-key` |
| `ALLOWED_ORIGINS` | `src/security.ts:21` | Vacío (solo mismo origen) | No | Lista de orígenes CORS separados por comas o `*` |
| `TRUST_PROXY` | `src/security.ts:30` | `1` si `RENDER`, si no `false` | No | Configuración de `trust proxy` de Express |
| `RATE_LIMIT_MAX` | `src/security.ts:96` | `10` | Sí | Trabajos máx. por IP y ventana |
| `RATE_LIMIT_WINDOW_MS` | `src/security.ts:96` | `3600000` (1 h) | Sí | Ventana del rate limit en ms |
| `MAX_QUEUED_JOBS` | `src/security.ts:100` | `5` | Sí | Máximo de trabajos simultáneos en estado `queued` o `processing` |
| `RUN_LOG` | `src/runlog.ts:20` | Activo (`!== 'off'`) | Sí | Desactiva el registro en `runs/` con `off` |
| `RUNS_DIR` | `src/runlog.ts:24`, `scripts/bench.ts:44`, `scripts/compare-runs.ts:20` | `runs` | Sí | Directorio destino de los registros |
| `RUN_LOG_VIDEO` | `src/runlog.ts:244` | Desactivado | Sí | Con `1`/`true`/`on` copia también `reel.mp4` a `runs/` |
| `BENCH_URL` | `scripts/bench.ts:38` | `http://localhost:3000` | N/A | URL objetivo del script de benchmark |
| `OPENAI_API_KEY` | `scripts/bench.ts:84` | — | N/A | Solo usada por `scripts/bench.ts` para enviarla como BYOK cuando el servidor usa OpenAI |

---

## 7. Dudas o comportamientos ambiguos

1. **Un vídeo bruto frente a múltiples vídeos brutos:** En v1 solo se acepta un único archivo (`upload.single('video')`). ¿El caso de uso real en v2 seguirá siendo un único vídeo continuo del recorrido, o será necesario aceptar múltiples clips/archivos por inmueble?
2. **Identidad de `bold_showcase`:** En `src/styles.ts` y FFmpeg existe como 4.º estilo (con `wipeleft`, `staggered` y sin `secondaryMax`), pero en Remotion se redirige íntegramente a `urban_dynamic` (`src/reel-props.ts:14`). ¿La intención es que `bold_showcase` tenga una plantilla diferenciada o que desaparezca/se fusione con `urban_dynamic`?
3. **Etalonaje por estilo en Remotion:** `src/remotion.service.ts:28, 142` aplica un único `PREPROCESS_GRADE` fijo a todos los estilos e ignora `style.grade`. ¿Se omitió el etalonaje diferenciado en Remotion a propósito o se pretendía mantener el mismo etalonaje por familia que en FFmpeg?
4. **Comportamiento esperado de `clean_reveal_side`, `quick_flash` y el hook de `warm_minimal`:**
   - El prompt describe `clean_reveal_side` con `0,5 s` de plano limpio antes del texto (cumplido en FFmpeg), pero Remotion fija `delay: 0` por la regla de scroll-stop (`HOOK_ENTER_FRAMES = 11`). ¿Cuál es el comportamiento deseado?
   - En FFmpeg, `clipText()` (`src/video.service.ts:238-244`) fuerza `center_bold` para `full_centered` y `quick_flash`, pisando el `lower_third_left` forzado por `warm_minimal` y cualquier edición manual del layout del clip 0. ¿Debe respetarse siempre `clip[0].text_layout` o debe mandar `hook_variant`?
5. **Mantenimiento de dos motores de render (`remotion` vs `ffmpeg`):** FFmpeg (720×1280, end card plana con `primaryColor`, tipografía única) sirve hoy como motor para servidores de 512 MB y como fallback de Remotion (1080×1920, end card sobre fotograma desenfocado, 6 fuentes `.woff2`). ¿Sigue siendo requisito soportar ambos motores en v2 o uno de ellos quedará obsoleto?
6. **Validación estricta del precio y campos de entrada:** Actualmente `src/facts.ts:25-28` exige explícitamente `€`/`eur`/`euros` para reconocer el precio; si el usuario escribe un importe sin moneda, `runPipeline()` fuerza `showPrice = false` antes de llamar a la IA y descarta el precio. ¿La nota seguirá siendo texto libre estricto con esa regla, o se prevé recibir metadatos estructurados del inmueble?
7. **Semántica de `primaryColor` y `accentColor` entre `brand.json` y el editor:** En `src/review.ts:208-214`, el control `"Color de acento"` del editor (`options.accentColor`) sobreescribe `brand.primaryColor` (que en Remotion pinta acentos, pero en FFmpeg pinta todo el fondo de la end card, sin volver a validar contraste con `brand.accentColor`). ¿Cuál debe ser exactamente el rol de cada color?
8. **Regla canónica de anti-monotonía y versión de prompt de Gemini:** El prompt v1 (`src/openai.service.ts:189`) habla de un máximo de `4 s` (120 frames) consecutivos en la misma estancia, mientras `src/clips.ts:43` aplica `5.5 s` (165 frames). Además conviven `GEMINI_BASE` (v1, por defecto) y `GEMINI_BASE_V2` (v2). ¿Cuál de los dos umbrales (4 s vs 5,5 s) y cuál de los dos prompts refleja el criterio editorial deseado?
9. **Vigencia de la ruta OpenAI BYOK por fotogramas:** ¿La vía `openai` (extracción de 40 frames + BYOK en formulario + 4 estrategias de fallback) sigue siendo un requisito activo junto a Gemini vídeo nativo, o es un legado de la primera iteración?
10. **Uso real de `music_mood`:** El esquema pide a la IA tanto `music_mood` (`luxury_chill` | `warm_acoustic` | `upbeat_modern`) como `selected_music_id`, pero `resolveMusicFile()` nunca consulta `music_mood` (solo se muestra en el texto del resumen de la UI). ¿Tiene alguna finalidad funcional prevista o es redundante con `selected_music_id` y `visual_style`?
11. **Configuración de `watermark` en `brand.json`:** La interfaz `BrandConfig` (`src/brand.ts:20`) incluye `watermark?: boolean`, pero `loadBrandConfig()` no lo lee de `brand.json` (solo se puede desactivar manualmente en el editor). ¿Debería ser configurable por agencia desde `brand.json`?
