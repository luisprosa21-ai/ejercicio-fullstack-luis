# Hoja de ruta v2

Estado de cada entregable. Se marca `[x]` solo con `pnpm check` en verde.

## Hito 1 — Fundaciones y contratos

- [x] Rama `v2/core-pipeline` y monorepo pnpm (TS estricto, Vitest, ESLint + Prettier)
- [x] `AGENTS.md` (+ `CLAUDE.md`/`GEMINI.md` → `@AGENTS.md`), `docker-compose.yml` (PostgreSQL + Redis)
- [ ] `packages/core`: vocabulario, schemas Zod (`MediaSource`, `facts`, `BrandKit`, `ReelPlan`, `ReelProps`), estilos y reglas deterministas
- [ ] `prompts/`: capas `base/` y `styles/`, `builder.ts` con `PROMPT_VERSION`
- [ ] `packages/db`: Drizzle (`tenants`, `brand_kits`, `jobs`, `plan_versions`) y migraciones

## Hito 2 — Pipeline de extremo a extremo

- [ ] `packages/remotion`: 4 plantillas reales con tokens de `BrandKit`, Ken Burns, EndCard y safe zones
- [ ] `apps/worker`: toolkit FFmpeg (probe, reencuadre 9:16, etalonaje, `tpad`, proxy, loudnorm, auditoría)
- [ ] `apps/worker`: cliente Gemini (Files API para vídeo, multimodal para fotos) y orquestación BullMQ
- [ ] `apps/api`: Fastify REST + multipart + SSE de progreso
- [ ] Prueba E2E real: subida → cola → plan → render Remotion → loudnorm → auditoría → descarga

## Hito 3 — Fuera de alcance de esta rama

- [ ] Editor web de revisión (`@remotion/player`) y endpoint de re-render manual
- [ ] Autenticación por tenant, rate limiting y cuotas
- [ ] Almacenamiento de objetos (S3/Azure Blob) en lugar de disco local
- [ ] Biblioteca musical completa (`assets/music/`) y fuentes autoalojadas
- [ ] HDR → SDR (tonemapping) y estabilización (`vidstab`)
