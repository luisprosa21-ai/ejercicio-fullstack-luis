# ReelMaker Inmobiliario

Convierte vídeos inmobiliarios en bruto en Reels/TikTok verticales (720×1280, 9:16) listos para publicar.
Node.js 20 + Express + TypeScript (`tsx`), FFmpeg y OpenAI `gpt-5.4` en modo **BYOK**.

## Cómo funciona

1. `POST /api/process` recibe el vídeo (`.mp4`, `.mov`, `.webm`, máx. 250 MB), la API key y la nota del inmueble, y responde `{ jobId }` al instante.
2. En segundo plano se extraen 26 fotogramas (512 px), se envían a `gpt-5.4` en **una sola llamada** con Structured Outputs y se obtiene: datos normalizados (null si faltan), highlights visuales, 6–7 clips ordenados narrativamente con rótulos, `hook_title` y `end_card`.
3. FFmpeg renderiza cada clip por separado, añade una tarjeta final de 3 s, concatena con `concat demuxer` y mezcla `assets/music.mp3` con fundido de salida.
4. El frontend hace polling a `GET /api/status/:jobId` cada 2 s y reproduce/descarga `GET /api/video/:jobId`.

## Estructura

```
src/server.ts          API, cola de jobs en memoria y limpieza de /tmp (30 min)
src/openai.service.ts  Llamada única a gpt-5.4 con JSON Schema estricto (fotogramas)
src/gemini.service.ts  Análisis nativo del vídeo con Gemini (File API), misma interfaz de plan
src/video.service.ts   ffprobe, fotogramas, render por clip, end card, montaje y música
src/styles.ts          Catálogo de familias estéticas y saneado de la dirección de arte
src/overlays.ts        Rótulos: layouts, animaciones, velo degradado y word-wrap
src/transitions.ts     Línea de tiempo exacta de cortes y xfade
src/demo.service.ts    Plan de edición sin IA para el modo demo
src/clips.ts           Validador determinista de clips (importancia, solapes, inventario) y muestreo
src/remotion.service.ts Pipeline híbrido: preprocesado FFmpeg + composición y render con Remotion
src/env.ts             Carga de .env (RENDER_ENGINE, etc.) sin dependencias
remotion/              Proyecto Remotion: Root, tipos, línea de tiempo y plantillas
src/brand.ts           Lectura y validación de brand.json (Brand Kit)
src/edit.ts            Plan editorial compartido: reglas automáticas o plan revisado a mano (editor)
src/review.ts          Editor en dos pasos: contenido de la revisión, miniaturas y validación de /api/render
src/loudness.ts        Normalización de sonoridad del MP4 final (−14 LUFS, pico ≤ −1 dBTP)
src/endcard.ts         Reglas puras del editor (limpieza de textos y conmutadores de la tarjeta final)
src/reel-props.ts      Plan → props de Remotion: compartido por el render y el visor del navegador
preview/index.tsx      Visor del editor (@remotion/player), empaquetado con esbuild en public/preview/
brand.json             Marca activa (ver brand.example.json)
public/index.html      Interfaz (HTML + CSS + JS sin dependencias)
assets/                music.mp3, font.ttf y brands/ (logos de cada inmobiliaria)
```

## Ejecución local

Requisitos: Node 20.12+ y `ffmpeg`/`ffprobe` en el PATH.

```bash
npm install
cp .env.example .env     # pon aquí tus claves (.env está en .gitignore; .env.example se sube a git)
npm run remotion:bundle  # bundle precompilado del render (si no existe, se compila en el primer render; si existe, rehazlo tras cambiar remotion/)
npm run dev              # http://localhost:3000 (antes empaqueta el visor del editor: npm run preview:build)
npm run typecheck        # tsc --noEmit
```

Al arrancar, la consola muestra la configuración activa, por ejemplo `[config] arranque · .env: cargado · IA: gemini (gemini-3.8-flash) · GEMINI_API_KEY: definida · motor: remotion`. Si editas `.env` con el servidor en marcha, se recarga solo y se aplica al siguiente trabajo; recarga la página para que el formulario lo refleje.

## Arquitectura híbrida FFmpeg + Remotion

`RENDER_ENGINE` (en `.env` o en el entorno) elige el motor de composición. Sin definir se usa `ffmpeg`.

| | `remotion` | `ffmpeg` |
| --- | --- | --- |
| Resolución | 1080×1920 | 720×1280 |
| Composición | React + `TransitionSeries` (3 plantillas animadas) | filtros FFmpeg (4 familias) |
| RAM medida (pico) | ~1.4 GB render (+ Node) | ~215 MB |
| Dónde | local, servidor ≥ 2 GB | Render free (512 MB) |

- **Fase FFmpeg**: cada clip validado se recorta a 1080×1920 y 30 fps, sin audio, con orientación EXIF corregida y etalonaje ligero (`eq=contrast=1.05:brightness=0.02:saturation=1.08,unsharp=5:5:0.4:5:5:0.0`).
- **Servido local**: el propio servidor expone los clips, la música, las fuentes y el logo en `/render-assets`, solo a peticiones desde la máquina (403 desde fuera). Se usa HTTP en vez de `file://` para que las rutas funcionen igual en Windows y Linux.
- **Fase Remotion**:
  - Se guarda `remotion/last-props.json`.
  - `bundle()` (o el bundle precompilado de `build/remotion-bundle`) → `selectComposition()` → `renderMedia()`, con H.264, `yuv420p` y `bt709`.
  - Para que quepa en memoria: una pestaña de Chrome, sin codificación en paralelo y caché de vídeo de 64 MB. El pico medido bajó de 2.2 GB a 1.4 GB sin perder velocidad.
- **Red de seguridad**:
  - Con menos de 2 GB de RAM disponibles, `RENDER_ENGINE=remotion` se ignora y se usa FFmpeg.
  - Si Remotion falla (falta Chrome, memoria…), el trabajo se rehace con FFmpeg.
  - El resumen indica el motor usado y el aviso.
- **Plantillas** (`remotion/templates/`):
  - `editorial_luxury`: Playfair Display + Plus Jakarta Sans, fade de 12 fotogramas, zoom 1.00→1.04 y texto revelado con máscara.
  - `urban_dynamic`: Montserrat 800 en mayúsculas + Inter, cortes secos (como mucho 2 slides de 8 fotogramas, nunca seguidos), titular con spring, píldora y barra de progreso en `primaryColor`. Entra en la end card con corte.
  - `warm_minimal`: Cormorant Garamond + DM Sans, solo corte o fundido de 9 fotogramas (sin wipes) y una línea lateral fina de 3 px.
  - `bold_showcase` usa la plantilla urban.
  - Las tres respetan `layout` (`center_bold`, `top_badge`, `lower_third_left`) y ponen siempre un **scrim** detrás del texto: degradado inferior en el lower third, superior en el badge y radial en el centrado. Urban y warm usan una versión algo más densa y una sombra de texto más fuerte para paredes blancas y techos iluminados. El lower third queda a ≥ 260 px del borde inferior y ≥ 140 px del derecho.
  - **Hook**: el texto del clip 1 entra desde el fotograma 0, sin retardo en ninguna variante, y llega al 100 % de opacidad y a su posición final en 11 fotogramas (≈ 0.35 s) con la curva suave de cada familia. El resto de clips conserva sus tiempos.
  - `top_badge` va arriba a la derecha, alineado a la derecha, para no competir con el logo (arriba a la izquierda).
  - El titular `center_bold` nunca pasa de 2 líneas: se parte en dos líneas equilibradas sin salto automático y el cuerpo se reduce hasta que la más larga quepa en 840 px.
  - **Fuentes**: autoalojadas en `public/fonts/` (OFL, subconjunto latino con €, ² y ·) y cargadas con `staticFile()`: funcionan sin red en Studio y en el render. Si la agencia deja sus fuentes en `assets/fonts/` (`editorial.ttf`, `bold.ttf`, `regular.ttf`), esas tienen prioridad.
  - **End card** (90 fotogramas): fondo con un fotograma del clip hero desenfocado (`blur(18px) scale(1.08)`) y un velo oscuro de la familia (`rgba(22,18,15,0.72)` warm, `rgba(12,14,18,0.76)` urban). `primaryColor` solo como acento (divisor y botón CTA). El CTA nunca se parte (`white-space: nowrap`) y reduce el cuerpo si pasa de 28 caracteres; los datos se parten solo entre "·".
  - Logo con `opacity: 0.9` y música con fades de 0.5 s y 1.2 s.
  - Tras cambiar plantillas o fuentes: `npm run remotion:bundle` para regenerar el bundle precompilado.

### Remotion Studio

```bash
npm run studio        # props de ejemplo (clips de relleno) en http://localhost:3100
npm run studio:last   # el último reel generado, para retocar textos o clips y exportar desde Studio
```

`studio:last` lee los clips del servidor de la app, así que el servidor debe estar arrancado y el trabajo debe tener menos de 30 minutos.

### Licencia de Remotion

Remotion es gratuito para particulares y organizaciones de hasta 3 personas. A partir de 4 se necesita una Company License; para este caso de uso (vídeos automatizados) es el plan *Remotion for Automators*. La clave se pasa con `REMOTION_LICENSE_KEY`.

## Proveedores de IA: Gemini (vídeo nativo) y OpenAI

`AI_PROVIDER=gemini|openai`. Sin definir se usa `gemini` si existe `GEMINI_API_KEY`; si no, `openai`. Los dos devuelven **el mismo plan JSON**, y el validador, la marca y los motores de render no cambian.

- **Gemini** (`src/gemini.service.ts`):
  - Sube el vídeo completo con la File API (`ai.files.upload`) y espera a que el archivo pase de `PROCESSING` a `ACTIVE`, con un tiempo máximo de 180 s y error claro si queda `FAILED`.
  - Llama a `generateContent` con `responseMimeType: application/json` y `responseSchema`. El esquema común se traduce al formato de Gemini, con `nullable` y `propertyOrdering` para que el inventario se genere antes que los clips.
  - Borra siempre el archivo remoto en un `finally`, aunque el análisis falle.
  - No extrae fotogramas. Gemini ve el movimiento de cámara a 2 fps en vídeos de hasta 90 s y escucha el audio del comercial.
  - El resumen muestra el proveedor, el modelo y los tokens (`usageMetadata`: entrada, salida y razonamiento).
- **OpenAI**: el flujo anterior (fotogramas cada 1.5 s y key BYOK en el formulario).
- **Clave de Gemini**: es del servidor (`.env`), no BYOK. En un despliegue público, cualquiera que use la web consume tu cuota.
- **Modelo**: `GEMINI_MODEL` es configurable. Por defecto `gemini-3.8-flash`, porque `gemini-2.5-flash` se retiró en octubre de 2026.

### Reglas editoriales

- **Hook**: clip 1, el plano más impactante, de 2.0 a 3.0 s.
- **Bloques comerciales** (`block`): Zona social → Exterior / Atractivos → Cocina → Zona privada…, en el orden que mejor venda. Los clips de un bloque van seguidos.
- **Planos secuencia** (`continuous_shot`): el paso de una estancia contigua a otra en un mismo movimiento se mantiene como un solo clip, sin pasar del máximo de la familia.
- **Cortes limpios**: ningún clip empieza ni termina en un giro rápido, con desenfoque, enfocando al suelo o cruzando una puerta. Si el final gira hacia una puerta o pared, el modelo marca `ends_on_turn` y el validador recorta 0.4 s.
- **Hook de warm_minimal**: siempre `lower_third_left`, para no tapar el punto focal del plano de apertura.
- **Nunca dos `clean_no_text` seguidos**: si son de la misma estancia y ninguno tiene copy, se descarta el segundo; si no, uno recupera el texto (`lower_third_left` o `top_badge`, alternando con el último clip rotulado).
- **Aire visual**: 1–2 planos `clean_no_text`; desde 7 clips, al menos 2, no seguidos y repartidos (3 como mucho desde 10). Nunca dos textos seguidos sobre la misma estancia.
- **Copy** (`src/copy.ts`, también en código): hook de ≤ 4 palabras (1–2 líneas), títulos aspiracionales de ≤ 5 palabras y subtítulos de ≤ 4; nada de copy de portal ("Cocina americana totalmente equipada"…); solo lo que se ve en el clip (parking, garaje, trastero o precio van a la end card); nunca la misma palabra o ciudad en título y subtítulo. Con `showPrice: true` el precio se garantiza en `details_line`; si la nota no trae un precio válido, `showPrice` se trata como `false` en todo el trabajo. La end card no repite la ciudad entre headline y `details_line`, y los 3 últimos clips no repiten la ciudad ni sustantivos emotivos ("refugio", "hogar", "oasis"…) de la end card.
- **Transiciones**: dentro de un bloque siempre `cut`; la transición animada de la familia solo al cambiar de bloque. Se impone en código (`sanitizeArtDirection`), no depende de que el modelo obedezca.

## Análisis: muestreo, inventario y ritmo

- **Muestreo**: 1 fotograma cada 1.5 s (máximo 40, repartidos uniformemente), con `detail: "low"` y etiqueta `t=XX.Xs`.
- **Inventario** (`value_inventory`): gpt-5.4 lista primero cada atractivo con su timestamp. Si ningún clip lo cubre, el validador añade uno alrededor de ese instante; el resumen indica cuáles estaban cubiertos, cuáles se añadieron y cuáles faltan.
- **Ritmo estricto por familia** (30 fps): `urban_dynamic` 45–84 fotogramas (solo el hook llega a 90), `warm_minimal` 60–105, `editorial_luxury` 75–120. `importance` decide si un clip va a la parte alta (`hero`) o baja (`standard`) del rango. Total hasta 38 s, sin mínimo que se rellene: el objetivo es 20–25 s (6–8 clips) cuando hay estancias principales y extras de valor con planos limpios, y ~18 s (5 clips) solo si el bruto no da más.
- **Anti-checklist**: `room_type` es solo una etiqueta a posteriori, nunca una cuota de estancias; si una categoría no tiene un plano limpio, se omite. Del inventario solo se rescatan con un clip nuevo los atractivos `hero`; los secundarios sin clip quedan como `omitted`.
- **Extras diferenciales** (prompt): vestidores independientes, terrazas o balcones habitables, piscinas, bodegas, chimeneas y vistas con plano limpio tienen prioridad y no se confunden con zonas de servicio.
- **Quality gate** (prompt + `rejectServiceAreas` en `src/clips.ts`): fuera rellanos, portales, galerías, lavaderos, tendederos, patios interiores, pasillos, cuartos técnicos, calderas, garajes y trasteros, salvo que la nota los pida; el prompt prohíbe además personas, el operador, reflejos y reetiquetar una zona de servicio como estancia aspiracional.
- **Anti-monotonía**: como mucho 120 fotogramas seguidos en la misma estancia (`room`) y un plano limpio justo después del hook no pasa de 90.
- **Estancias secundarias** en warm y urban (segundo dormitorio, despacho o escritorio, vestidor, baño): como mucho 75 fotogramas (2.5 s) por clip, también tras fusiones; editorial no tiene este tope.
- **Tope por estancia en todo el reel** (`room_type`: `living`, `kitchen`, `bedroom`, `bathroom`, `exterior`, `other`; si falta, se deduce de `room`): `living` 2 clips y ≤ 30 % del metraje; `kitchen` y `bathroom` 1 clip por tipo; 1 por dormitorio y 1 por estancia `other` (un vestidor y una bodega no compiten entre sí); exterior sin tope. Se conserva el hook, luego el clip que cubre un atractivo del inventario, luego el `hero` y, a igualdad, el primero. El tope de 12 clips se aplica después, para no perder clips válidos.
- **Anti-jump-cut**: dos clips seguidos de la misma estancia a menos de 3 s en el vídeo original se funden (si caben en el máximo del estilo) o se descarta el peor.
- **In-points limpios** (prompt): cada clip empieza con el marco de la puerta ya cruzado y la exposición del móvil estabilizada; nunca sobre una pared blanca de pasillo.
- **Validador** (`src/clips.ts`):
  - Ningún solape supera 0.3 s ni se repite un intervalo.
  - Se descartan los clips de menos de 1.5 s.
  - Para no pasar de 38 s se acortan y descartan primero clips standard, nunca los que cubren un atractivo.
  - Siempre hay 1–2 planos limpios y al menos uno es hero.
  - El hook dura 2–3 s; el resto, el rango de su familia (también los `continuous_shot`).
  - Se fusionan clips consecutivos y cronológicos con un hueco ≤ 1.2 s si el resultado no supera el máximo de la familia, para evitar jump cuts. El hook no se fusiona.
  - Un atractivo rescatado del inventario se inserta al final del bloque más cercano en el tiempo, sin partir ningún bloque, y hereda ese bloque.
- **Estilo manual**: el selector del formulario fuerza `visual_style` en el prompt y en el plan.

## Dirección de arte modular

`gpt-5.4` decide el montaje completo y FFmpeg lo ejecuta de forma determinista. Cualquier valor inválido o incoherente se corrige en `src/styles.ts` antes del render.

| Familia | Uso | Ritmo por clip | Etalonaje (`eq`) | Transiciones | xfade |
| --- | --- | --- | --- | --- | --- |
| `editorial_luxury` | Chalets, áticos, gama alta | 2.5–4.0 s | contrast 1.05 · brightness 0.01 · saturation 1.06 | cut, fade, dissolve | 0.4 s |
| `urban_dynamic` | Alquileres, público joven | 1.5–2.8 s | 1.08 · 0.02 · 1.14 | cut, slideleft (máx. 2) | 0.2 s |
| `warm_minimal` | Familiares y luminosas | 2.0–3.5 s | 1.04 · 0.03 · 1.08 | cut, fade | 0.3 s |
| `bold_showcase` | Reformas, inversión | 1.5–2.8 s | 1.07 · 0.02 · 1.10 | cut, wipeleft, fade (máx. 2) | 0.25 s |

- **Nivel vídeo**:
  - `visual_style`: familia estética.
  - `hook_variant`:
    - `full_centered`: titular centrado desde t=0.
    - `clean_reveal_side`: 0.5 s de plano limpio y el titular entra por el lateral.
    - `quick_flash`: punch-in a 1.12 durante 0.3 s; solo si el primer clip dura ≥ 2.4 s.
  - `music_mood`: estado de ánimo general (informativo).
  - `selected_music_id` y `music_reason`: pista elegida del catálogo musical y por qué.
- **Nivel clip**:
  - `transition_in`: `cut` si es la misma estancia; xfade de la familia si cambia de estancia.
  - `text_layout`: `center_bold`, `lower_third_left`, `top_badge` o `clean_no_text`. Siempre hay 1–2 planos limpios y nunca 3 layouts iguales seguidos.
  - `text_animation`: `fade_in`, `slide_up` o `staggered`.
  - `caption` y `subtitle_detail`.
- **Preprocesado por clip**:
  - Etalonaje de la familia + `unsharp=5:5:0.45:5:5:0.0`.
  - Micro-zoom 1.00 → 1.035 con `scale` (`eval=frame`) + `crop`, sin `zoompan`. Si una versión de FFmpeg lo rechazara, el clip se reintenta sin zoom.
- **Rótulos**:
  - Sin cajas opacas: velo degradado oscuro de 40 bandas `drawbox` y texto blanco con sombra suave.
  - El dato secundario va en `accentColor`, o en blanco si el acento es oscuro.
  - Animaciones con expresiones de `t` (`alpha`, `x`, `y`).
- **Fuentes opcionales** en `assets/fonts/`:
  - `editorial.ttf` (editorial), `bold.ttf` (urban y bold), `regular.ttf` (subtítulos y warm).
  - En FFmpeg, si no existen se usa `assets/font.ttf`. En Remotion, si no existen se usa la pareja tipográfica de la familia (`public/fonts/`).
- **Música**: ver *Catálogo musical*. Lleva `afade` de entrada de 0.5 s y de salida de 1.2 s.

### Catálogo musical

`src/config/musicCatalog.ts` define N pistas por familia (`id`, `filename`, `styles`, `bpm`, `energy`, `mood`, `bestFor`). En cada análisis el prompt lista las pistas de la familia marcadas como `[disponible]` o `[no descargada]` y la IA devuelve `selected_music_id` según la personalidad del inmueble. `resolveMusicFile()` usa la pista elegida si está en disco; si no, otra disponible de la misma familia; y si no hay ninguna, `assets/music.mp3`, con un aviso en consola que dice qué archivo falta. Al arrancar, el servidor indica cuántas pistas hay y avisa de los `.mp3` que no estén registrados en el catálogo.

Archivos esperados en `assets/music/`:

| Familia | Archivos |
| --- | --- |
| `warm_minimal` | `warm_mediterranean_guitar.mp3`, `warm_soft_piano.mp3`, `warm_acoustic_folk.mp3`, `warm_morning_strings.mp3` (esta también para editorial) |
| `urban_dynamic` / `bold_showcase` | `urban_clean_deephouse.mp3`, `urban_modern_beat.mp3`, `urban_lofi_groove.mp3` (solo urban), `urban_future_pop.mp3` |
| `editorial_luxury` | `editorial_ambient_piano.mp3`, `editorial_cinematic_strings.mp3`, `editorial_lounge_jazz.mp3` |

Para añadir una canción: suelta el `.mp3` en `assets/music/` y añade su entrada al catálogo.

### Motor de transiciones y memoria

El plan de cortes y xfade se calcula en fotogramas exactos (`src/transitions.ts`). Hay dos formas de ejecutarlo:

- **`segments`** (por defecto):
  - Cada xfade se renderiza aparte con solo 2 entradas: la cola de un clip y la cabeza del siguiente.
  - El resto se une con concat demuxer sin recodificar.
  - Pico medido: **~215 MB**.
- **`graph`** (`REEL_TRANSITIONS=graph`):
  - Un único `filter_complex` encadenando `concat=n=2` y `xfade=...:offset=<acumulado>`.
  - Mismo número de fotogramas y mismo montaje; PSNR medio 43.6 dB frente a `segments`.
  - Abre todas las entradas a la vez: **345–430 MB** medidos.
  - No usar en Render free (512 MB).

## Brand Kit (`brand.json`)

Cada inmobiliaria piloto se configura con un `brand.json` en la raíz (plantilla: `brand.example.json`):

```json
{
  "agencyName": "Inmobiliaria Ejemplo",
  "primaryColor": "#1A365D",
  "accentColor": "#FFFFFF",
  "logoPath": "assets/brands/logo.png",
  "ctaText": "Escríbenos para agendar tu visita",
  "showPrice": true
}
```

- Se lee **en cada petición**: para cambiar de inmobiliaria basta con editar el archivo, sin reiniciar.
- **Campos**:
  - `primaryColor`: color de las cajas de rótulos (con transparencia) y fondo de la end card.
  - `accentColor`: color del texto y de la caja del CTA.
  - `logoPath`: PNG con transparencia (también JPG/WebP), ruta relativa a la raíz o absoluta. Si existe, va como marca de agua en (40,110), con un máximo de 140×100 px, y centrado en la end card, con un máximo de 240×160 px. Con logo, el hook y el bloque de texto se desplazan para no solaparse nunca con él.
  - `ctaText`: CTA exacto de la end card.
  - `showPrice: false`: el precio no aparece en el hook, los rótulos ni la end card. Se le indica a la IA y además se filtra en código.
- **Valores por defecto seguros**: si falta el archivo, un campo o el JSON es inválido, se usa gris oscuro `#1A1A1A`, texto blanco, sin logo, CTA generado por la IA y `showPrice: true`. Los avisos salen en el log del servidor con el prefijo `[brand]`.
- Si `accentColor` apenas contrasta con `primaryColor`, el texto pasa a blanco o casi negro para que siga siendo legible.
- El resumen del job (`summary.brand`) indica qué marca y logo se aplicaron.

## Medición y conjunto de referencia (fase 0)

Cada trabajo deja un registro en `runs/<fecha>_<job>/` (ignorado por git). Solo observa: no cambia el plan, los cortes ni el render, y si falla al escribir el trabajo sigue igual.

| Archivo | Contenido |
| --- | --- |
| `run.json` | Estado, commit, configuración (`AI_PROVIDER`, `GEMINI_MODEL`, `GEMINI_VIDEO_FPS`, `RENDER_ENGINE`...), nota, metadatos del bruto (fps nominal y medio, VFR, `start_time`, rotación, audio, color), parámetros enviados a la IA, tokens (entrada por modalidad, en caché, razonamiento, salida), tiempos por fase y métricas del MP4 final (duración y fotogramas reales frente a los previstos). |
| `plan.raw.json` | Respuesta de la IA tal cual. |
| `plan.json` | Plan normalizado, con marca aplicada. |
| `render.json` | Clips validados que se renderizaron, cobertura, dirección de arte y props de Remotion. |
| `stills/`, `contact.jpg` | Una captura del reel por segundo y la hoja de contactos. |

Variables: `RUN_LOG=off` lo desactiva, `RUNS_DIR` cambia la carpeta y `RUN_LOG_VIDEO=1` guarda también el reel. El estado del trabajo (`/api/status`) y el resumen incluyen `run_id`; la interfaz muestra los tokens por tipo y los servidos desde caché.

**Conjunto de referencia** (`bench/`, también ignorado salvo el ejemplo):

1. Copia `bench/cases.example.json` a `bench/cases.json` con 3–5 brutos reales (ruta, nota y estilo, o `null` para automático).
2. Con el servidor en marcha: `npm run bench -- --repeat 2 --golden`. Guarda la primera ejecución de cada caso en `bench/golden/<caso>/` y la segunda sirve para medir la variación natural del modelo con el mismo código.
3. Tras un cambio: `npm run bench` y `npm run compare -- --golden <caso> latest --out informe.md`. El informe compara tokens, tiempos, cortes clip a clip, el MP4 final y el parecido visual (SSIM) de las capturas.

Si el servidor usa OpenAI, `npm run bench` lee la key de `OPENAI_API_KEY` en el entorno del script; no se guarda en ningún archivo.

## Fiabilidad y seguridad (fases 1 y 2)

- **Razonamiento de Gemini** (`GEMINI_THINKING_LEVEL`: `minimal`, `low`, `medium`, `high` o vacío). Vacío = el nivel del modelo (en `gemini-3.8-flash`, `medium`). En la línea base el razonamiento fue más del 90 % de los tokens de salida y unos 2/3 del tiempo de análisis. Si el modelo rechaza el nivel, se repite una vez sin él y se avisa. El nivel aplicado, los tokens de razonamiento y los de caché (`cached_content_tokens`, 0 si no hubo acierto) quedan en `run.json`.
- **Versión del prompt de Gemini** (`GEMINI_PROMPT_VERSION`: `v1` por defecto o `v2`). La v2 deja lo mecánico al código (duraciones, topes, anti-monotonía, planos sin texto, transiciones, cifras, clichés) y se centra en criterio visual (encuadre amplio, luz natural, cámara estable, punto focal) y en cubrir todas las estancias con material bueno, con un objetivo de clips según la duración del bruto. La versión usada queda en `run.json` (`ai_request.prompt_version`).
- **Contraste de cifras** (`src/facts.ts`): la nota es la fuente de verdad de precio, m², habitaciones, baños, ubicación y operación. Si la IA da otro valor, se usa el de la nota; si la nota trae varios candidatos (parcela y construidos, baños y aseo), vale cualquiera; si la nota no trae el dato, se elimina. Los títulos, subtítulos y la línea de datos con cifras o ciudad equivocadas se corrigen o se quitan, y cada cambio aparece como aviso.
- **Nota como dato no confiable** (`src/note.ts`): se quitan caracteres invisibles y de control, se neutralizan delimitadores (comillas triples, bloques de código, etiquetas, prefijos de rol) y la nota viaja dentro de `<nota_inmueble>` con la advertencia de que no contiene instrucciones; el prompt de sistema lo repite. Las frases típicas de inyección generan un aviso, sin bloquear.
- **Servidor** (`src/security.ts`):
  - `APP_API_KEY`: clave de acceso para `/api/process`, `/api/analyze`, `/api/render` y `/api/check-key` (cabecera `X-API-Key` o `Authorization: Bearer`). La interfaz la pide una vez y la guarda solo en la pestaña. `/api/status` y `/api/video` siguen accesibles por el id del trabajo, un UUID imposible de adivinar (una etiqueta `<video>` no puede enviar cabeceras). Sin `APP_API_KEY` no hay autenticación y el arranque lo avisa (en Render, con un aviso destacado).
  - `ALLOWED_ORIGINS`: orígenes CORS separados por comas; vacío = solo el mismo origen.
  - `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW_MS`: trabajos por IP (10 por hora por defecto), comprobado antes de aceptar la subida. `/api/check-key`: 20 cada 10 min.
  - `MAX_QUEUED_JOBS`: trabajos en cola o en proceso a la vez (5); protege la cuota aunque lleguen desde muchas IPs.
  - `TRUST_PROXY`: proxies delante del servidor para leer la IP real (en Render se detecta solo).
- **Tiempo máximo de Remotion** (`RENDER_TIMEOUT_MS`, 10 min por defecto, mínimo 30 s): cubre preprocesado, composición y render; si se agota, se cancela Chrome con `makeCancelSignal`, se entrega con FFmpeg y se avisa de que el acabado es distinto (720x1280).
- **Auditoría del MP4** (`src/audit.ts`): una pasada de FFmpeg con `blackdetect` (negro ≥ 0,3 s), `freezedetect` (congelado ≥ 1,5 s, sin contar la end card, que es estática a propósito) y `ebur128` (sonoridad integrada, rango y pico verdadero; referencia −14 LUFS y pico ≤ −1 dBTP). Solo avisa: el resultado va al resumen del trabajo (`summary.audit`, `summary.warnings`) y a `run.json`.

## Editor en dos pasos y sonoridad (fase 3)

- **Revisar antes de renderizar.** En la interfaz, **Analizar y revisar** sube el vídeo a `POST /api/analyze`: se analiza con la IA igual que en `/api/process` (mismos tokens) y el trabajo queda en estado `review`. `GET /api/status/:jobId` devuelve entonces `review` con el plan ya saneado (reglas de clips, textos y cifras aplicadas), una miniatura por clip, la duración del bruto, los estilos, las músicas disponibles y la marca. En la pantalla de revisión se ajustan:
  - tiempos (±0,5 s dentro del bruto, mínimo 1 s por plano), orden, borrado y clips nuevos;
  - hook, título y subtítulo de cada plano (aviso suave a partir de 4 y 5 palabras, nunca bloquea);
  - diseño del texto por plano y el interruptor **Mostrar texto en este plano** (pasa a `clean_no_text` sin borrar el texto);
  - estilo global y música (con preescucha), sin volver a llamar a la IA;
  - tarjeta final (titular, datos, CTA y conmutadores de precio, ubicación, m² y CTA);
  - logo de `brand.json`, otro logo subido (PNG/JPG/WebP ≤ 2 MB, validado por su firma) o ninguno, marca de agua sí/no y color de acento.
- **Renderizar vídeo final** envía `POST /api/render` (multipart: `payload` JSON y `logo` opcional). El servidor valida todo: tiempos finitos dentro de `[0, duración]`, fin > inicio, mínimo 1 s, como mucho 20 clips y 60 s en total; textos sin etiquetas ni caracteres de control; estilos, layouts, transiciones, estancias y música contra sus catálogos. Los datos del inmueble y el inventario salen siempre del análisis del servidor, y `showPrice: false` de `brand.json` no se puede saltar. Se renderiza respetando el orden, los tiempos y los textos revisados (modo `manual`), con la misma auditoría y el mismo registro en `runs/` (`plan.review.json`, `plan.edited.json`, `edit_mode` y `editor` en `run.json`). Se puede volver a renderizar desde el editor: cada render extra crea su propio registro (`parent_run`).
- **Generar sin revisar** sigue usando `POST /api/process` en un solo paso; `npm run bench` y `npm run compare` no cambian.
- Los trabajos en revisión caducan tras 30 min sin actividad. Miniaturas (`/api/frame/:jobId?t=`) y preescucha (`/api/music/:jobId/:pista`) usan el id del trabajo, como `/api/video`.
- **Vista previa en vivo** (`preview/`, `@remotion/player` 4.0.548, misma versión que `remotion`). La pantalla de revisión tiene dos columnas: a la izquierda el editor (los planos en acordeón: solo el activo se despliega) y a la derecha, fija, la composición real de Remotion en 9:16 con sus controles. El visor reutiliza `RealEstateReel` y las props salen de `src/reel-props.ts`, la misma traducción que usa el render, así que tipografías, plantillas, animaciones, rótulos, logo, transiciones y tarjeta final coinciden con el MP4. Diferencias: en el navegador cada clip es un tramo del vídeo bruto con `<Html5Video>` (`<OffthreadVideo>` solo funciona en el render) con el mismo encuadre que el preprocesado (recorte centrado o encajado sobre fondo desenfocado) y un etalonaje aproximado con CSS.
  - El vídeo del visor es el archivo local (`URL.createObjectURL`): sin red y con saltos instantáneos. Si no está en memoria, se usa `GET /api/jobs/:jobId/source` (Range, `206 Partial Content`). Si el navegador no puede decodificarlo (p. ej. HEVC), cada plano muestra su fotograma fijo.
  - Al elegir o editar un plano el visor salta a él (al ajustar el inicio, a su primer fotograma; al ajustar el fin, al último; al editar textos, cuando el rótulo ya se lee). Al editar la tarjeta final salta a ella. Estilo, color, logo, música y textos se aplican al instante.
  - **Zonas seguras (Reels/TikTok)**: guía superpuesta solo en el visor (cabecera, columna de iconos y descripción), con las mismas cotas que `SAFE` en `remotion/timeline.ts`.
  - `npm run preview:build` genera `public/preview/preview.js` (no se sube a git; se ejecuta solo antes de `npm run dev` y `npm start`, y en la imagen Docker). `npm run preview:watch` lo regenera al editar `preview/`, `remotion/` o `src/`.
- **Sonoridad** (`src/loudness.ts`): tras el render (FFmpeg o Remotion) el audio se normaliza a −14 LUFS integrados con `loudnorm` en dos pasadas (objetivo de pico −1,5 dBTP para dejar margen al AAC; la auditoría comprueba que el resultado real queda ≤ −1 dBTP). El vídeo se copia sin recodificar y la duración no cambia. El resultado va a `summary.loudness` y `run.json`; si falla, se entrega con el volumen original y un aviso.

## Modo demo

Activa el interruptor **Modo demo** en la interfaz para probar la app sin API key de OpenAI: no se llama a la IA ni se extraen fotogramas; los datos se leen de la nota con expresiones regulares (precio, m², habitaciones, baños, tipo, operación, ubicación) y se montan 6 clips repartidos uniformemente con rótulos genéricos. Sirve para validar FFmpeg, la música, la fuente y la UI sin coste. Para desactivarlo en producción: variable de entorno `DEMO_MODE=false`.

## Despliegue en Render

1. Añade `assets/music.mp3` y `assets/font.ttf` al repositorio.
2. New → Web Service → Docker. Render inyecta `PORT`. Health check opcional: `/healthz`.
   - **Plan Free (512 MB)**: sin build args. La imagen no lleva Chrome y usa el motor FFmpeg.
   - **Plan ≥ 2 GB con Remotion**: build arg `WITH_REMOTION=true`. Instala las librerías de Chrome, descarga Chrome Headless Shell, fija `RENDER_ENGINE=remotion` y sube el heap de Node a 1 GB.
3. El bundle de Remotion se precompila siempre en la build (etapa `remotion-bundle`).

## Decisiones clave

- **512 MB de RAM**: un único pipeline a la vez, `-threads 2`, `-preset veryfast`, un proceso FFmpeg por clip y fondo desenfocado calculado a 180×320. Pico medido ≈ 230 MB con un vídeo 4K.
- **Concat sin recodificar**: todos los segmentos usan los mismos parámetros (`-r 30 -pix_fmt yuv420p -profile:v main -video_track_timescale 30000`).
- **Rotación**: se lee `rotate`/`side_data_list` y se intercambian ancho y alto en ±90° antes de decidir vertical u horizontal.
- **Rótulos**: word-wrap a 24 caracteres, un `.txt` por línea con `textfile=` y `expansion=none`, centrados en las Safe Zones (hook al 18 %, rótulo al 70 %). Si falta `font.ttf` se usa DejaVu Sans Bold.
- **Clips seguros**: se recortan a `[0, duración]`, se eliminan duplicados y, si no quedan al menos 3 válidos, se reparten uniformemente.
- **Compatibilidad con gpt-5.4**: se usa la Responses API (`reasoning.effort: "low"`, `text.format` json_schema strict, `store: false`). Si OpenAI rechaza un parámetro con un 400/404 de compatibilidad, se pasa al siguiente modo: Responses sin reasoning → Chat Completions con json_schema (sin `reasoning_effort`) → Chat Completions con `json_object`. Los errores de key, saldo o acceso al modelo cortan la cadena al momento. El modo usado se muestra en la UI.
- **Salida validada en runtime**: el JSON del modelo se normaliza (números como texto, "N/D", campos ausentes, captions > 6 palabras) antes de llegar a FFmpeg.
- **BYOK**: la key llega en cada petición, se aplica `.trim()`, vive solo en memoria durante el job y nunca se escribe en disco, entorno ni logs. Al pegarla se eliminan comillas, `Bearer ` y caracteres invisibles. `organization`/`project` se fuerzan a `null` para que variables `OPENAI_ORG_ID`/`OPENAI_PROJECT_ID` del servidor no se mezclen con la key del usuario. Antes de subir el vídeo, `POST /api/check-key` valida la key y el acceso al modelo sin gastar tokens. Los errores de OpenAI se traducen a mensajes propios para no filtrar fragmentos de la key.
- **Costes**: el `summary` del job incluye `usage` (tokens de entrada, salida y razonamiento) y se muestra en la UI.

## API

| Método | Ruta | Respuesta |
| --- | --- | --- |
| GET | `/api/config` | `{ demoEnabled, engine }` |
| POST | `/api/check-key` (JSON: `apiKey`) | `{ ok: true }` o `{ error }` |
| POST | `/api/process` (multipart: `apiKey` o `demo=true`, `propertyInfo`, `video`, `visualStyle` opcional) | `202 { jobId }` |
| POST | `/api/analyze` (mismos campos que `/api/process`) | `202 { jobId }` → estado `review` |
| POST | `/api/render` (multipart: `payload` = `{ jobId, plan, options }`, `logo` opcional) | `202 { jobId }` |
| GET | `/api/status/:jobId` | `{ status, progress, step, videoUrl, summary, error, review? }` |
| GET | `/api/frame/:jobId?t=` · `/api/music/:jobId/:pista` · `/api/brand-logo/:jobId` | miniatura, preescucha, logo (editor) |
| GET | `/api/jobs/:jobId/source` (admite `Range`) · `/api/jobs/:jobId/font/...` | vídeo bruto y fuentes propias para el visor |
| GET | `/api/video/:jobId[?download]` | `video/mp4` |

Códigos de error: `INVALID_API_KEY`, `NO_CREDIT`, `RATE_LIMIT`, `MODEL_ACCESS`, `REGION_BLOCKED`, `AI_TIMEOUT`, `AI_UNAVAILABLE`, `AI_INVALID`, `UNSUPPORTED_FORMAT`, `FILE_TOO_LARGE`, `PROCESSING_ERROR`; editor: `JOB_NOT_FOUND`, `JOB_BUSY`, `INVALID_PLAN`, `INVALID_LOGO`, `INVALID_RENDER_REQUEST`, `QUEUE_FULL`.
