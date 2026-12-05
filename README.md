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
src/openai.service.ts  Llamada única a gpt-5.4 con JSON Schema estricto
src/video.service.ts   ffprobe, extracción de fotogramas, render, concat y música
src/demo.service.ts    Plan de edición sin IA para el modo demo
src/brand.ts           Lectura y validación de brand.json (Brand Kit)
brand.json             Marca activa (ver brand.example.json)
public/index.html      Interfaz (HTML + CSS + JS sin dependencias)
assets/                music.mp3, font.ttf y brands/ (logos de cada inmobiliaria)
```

## Ejecución local

Requisitos: Node 20+ y `ffmpeg`/`ffprobe` en el PATH.

```bash
npm install
npm run dev          # http://localhost:3000
npm run typecheck    # tsc --noEmit
```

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

## Modo demo

Activa el interruptor **Modo demo** en la interfaz para probar la app sin API key de OpenAI: no se llama a la IA ni se extraen fotogramas; los datos se leen de la nota con expresiones regulares (precio, m², habitaciones, baños, tipo, operación, ubicación) y se montan 6 clips repartidos uniformemente con rótulos genéricos. Sirve para validar FFmpeg, la música, la fuente y la UI sin coste. Para desactivarlo en producción: variable de entorno `DEMO_MODE=false`.

## Despliegue en Render

1. Añade `assets/music.mp3` y `assets/font.ttf` al repositorio.
2. New → Web Service → Docker, plan Free. No necesita variables de entorno (Render inyecta `PORT`).
3. Health check opcional: `/healthz`.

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
| GET | `/api/config` | `{ demoEnabled }` |
| POST | `/api/check-key` (JSON: `apiKey`) | `{ ok: true }` o `{ error }` |
| POST | `/api/process` (multipart: `apiKey` o `demo=true`, `propertyInfo`, `video`) | `202 { jobId }` |
| GET | `/api/status/:jobId` | `{ status, progress, step, videoUrl, summary, error }` |
| GET | `/api/video/:jobId[?download]` | `video/mp4` |

Códigos de error: `INVALID_API_KEY`, `NO_CREDIT`, `RATE_LIMIT`, `MODEL_ACCESS`, `REGION_BLOCKED`, `AI_TIMEOUT`, `AI_UNAVAILABLE`, `AI_INVALID`, `UNSUPPORTED_FORMAT`, `FILE_TOO_LARGE`, `PROCESSING_ERROR`.
