# reels-inmobiliarios · v2

Convierte **un vídeo bruto o un lote de fotos** de un inmueble en un reel vertical `1080×1920 @ 30 fps`
listo para Instagram Reels y TikTok, con **Gemini** (análisis y guion), **Remotion** (render) y un
toolkit **FFmpeg** determinista (reencuadre, etalonaje, loudnorm a -14 LUFS y auditoría).

> Rama `v2/core-pipeline`: rediseño desde cero. La v1 sigue en `main`; su auditoría está en
> [`docs/v1-audit.md`](docs/v1-audit.md). Guía para agentes y convenciones: [`AGENTS.md`](AGENTS.md).

## Puesta en marcha

```bash
corepack enable && pnpm install
cp .env.example .env            # rellena GEMINI_API_KEY (o AI_PROVIDER=fixture para probar sin IA)
docker compose up -d            # PostgreSQL + Redis
pnpm db:migrate
pnpm dev:api                    # http://localhost:3000
pnpm dev:worker                 # requiere ffmpeg/ffprobe en el PATH
```

El worker necesita Chrome Headless Shell para Remotion (lo descarga `@remotion/renderer` o se indica con
`REMOTION_BROWSER_EXECUTABLE`) y al menos 2 GB de RAM.

## Uso rápido

```bash
curl -X POST localhost:3000/v1/jobs \
  -F 'payload={"note":"Ático con terraza y vistas al mar","facts":{"rooms":2,"bathrooms":2,"price":690000,"location":"Marbella"},"style":"auto"}' \
  -F video=@recorrido.mov
# → 202 { "id": "…", "links": { "events": "/v1/jobs/…/events", … } }

curl -N localhost:3000/v1/jobs/<id>/events      # progreso en vivo (SSE)
curl -o reel.mp4 localhost:3000/v1/jobs/<id>/video
```

Para fotos, sustituye `-F video=@…` por 3–30 campos `-F photos=@foto.jpg`.

## Calidad

```bash
pnpm check                      # typecheck + lint + test
RUN_RENDER_TESTS=1 REMOTION_BROWSER_EXECUTABLE=/ruta/chrome-headless-shell \
  pnpm vitest run --project worker   # incluye el E2E con Remotion real
```

Los tests que necesitan FFmpeg o PostgreSQL (`DATABASE_URL`) se activan solos cuando están disponibles.

## Documentación

- [`docs/architecture.md`](docs/architecture.md): arquitectura, contratos, decisiones, API y dependencias.
- [`docs/plan.md`](docs/plan.md): hoja de ruta y estado de los hitos.
