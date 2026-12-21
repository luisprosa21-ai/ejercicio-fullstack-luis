# Hoja de ruta v2

Estado de cada entregable. Se marca `[x]` solo con `pnpm check` en verde.

## Hito 1 — Fundaciones y contratos

- [x] Rama `v2/core-pipeline` y monorepo pnpm (TS estricto, Vitest, ESLint + Prettier)
- [x] `AGENTS.md` (+ `CLAUDE.md`/`GEMINI.md` → `@AGENTS.md`), `docker-compose.yml` (PostgreSQL + Redis)
- [x] `packages/core`: vocabulario, schemas Zod (`MediaSource`, `facts`, `BrandKit`, `ReelPlan`, `ReelProps`), estilos y reglas deterministas
- [x] `prompts/`: capas `base/` y `styles/`, `builder.ts` con `PROMPT_VERSION`
- [x] `packages/db`: Drizzle (`tenants`, `brand_kits`, `jobs`, `plan_versions`) y migraciones

## Hito 2 — Pipeline de extremo a extremo

- [x] `packages/remotion`: 4 plantillas reales con tokens de `BrandKit`, Ken Burns, EndCard y safe zones
- [x] `apps/worker`: toolkit FFmpeg (probe, reencuadre 9:16, etalonaje, `tpad`, proxy, loudnorm, auditoría)
- [x] `apps/worker`: cliente Gemini (Files API para vídeo, multimodal para fotos) y orquestación BullMQ
- [x] `apps/api`: Fastify REST + multipart + SSE de progreso
- [x] Prueba E2E real: subida → cola → plan → render Remotion → loudnorm → auditoría → descarga
- [x] Revisión editorial ligera (`reviewPlan`, pasada 2 solo texto) con parches deterministas y fail-open

### Verificación E2E (20/12/2026)

- API + worker reales con PostgreSQL 16 y Redis locales, `AI_PROVIDER=fixture` (sin clave de Gemini en el entorno).
- Vídeo de móvil 25 s con rotación 90° → `editorial_luxury` → MP4 1080×1920, H.264 `yuv420p` `bt709`, AAC 48 kHz,
  21,1 s, -14,0 LUFS / -1,4 dBTP, auditoría sin negros ni congelados. SSE con 27 eventos de progreso + `done`.
- 5 fotos + BrandKit propio + `bold_showcase` + `showPrice: false` → 16,5 s, -13,9 LUFS, precio oculto.
- Pendiente: la misma prueba con `AI_PROVIDER=gemini` y una clave real.

## Hito 3 — Fuera de alcance de esta rama

- [ ] Editor web de revisión (`@remotion/player`) y endpoint de re-render manual
- [ ] Autenticación por tenant, rate limiting y cuotas
- [ ] Almacenamiento de objetos (S3/Azure Blob) en lugar de disco local
- [ ] Biblioteca musical completa (`assets/music/`): hoy solo existe `assets/music.mp3` (`default_fallback`)
- [ ] Prueba E2E con Gemini real y ajuste fino de prompts con casos de `bench`
- [ ] Orientación EXIF de fotos de móvil y HEIC
- [ ] HDR → SDR (tonemapping) y estabilización (`vidstab`)
