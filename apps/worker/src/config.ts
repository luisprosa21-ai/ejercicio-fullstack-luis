import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** Las rutas relativas se resuelven desde la raíz del monorepo (API y worker comparten STORAGE_DIR). */
const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const repoPath = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((p) => resolve(REPO_ROOT, p));
import { THINKING_LEVELS } from './ai/gemini.js';

const empty = (v: unknown) => (v === '' ? undefined : v);

/** Configuración del worker validada con Zod (falla al arrancar si es inválida). */
export const workerEnvSchema = z
  .object({
    NODE_ENV: z.string().default('development'),
    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().default('redis://localhost:6379'),
    STORAGE_DIR: repoPath('./storage'),
    MUSIC_DIR: repoPath('./assets/music'),
    AI_PROVIDER: z.enum(['gemini', 'fixture']).default('gemini'),
    GEMINI_API_KEY: z.preprocess(empty, z.string().optional()),
    GEMINI_MODEL: z.string().default('gemini-3.8-flash'),
    GEMINI_THINKING_LEVEL: z.preprocess(empty, z.enum(THINKING_LEVELS).optional()),
    GEMINI_VIDEO_FPS: z.preprocess(empty, z.coerce.number().positive().max(24).optional()),
    GEMINI_FILE_TIMEOUT_MS: z.coerce.number().int().positive().default(180_000),
    /** Segunda pasada de crítica editorial (solo texto). Fail-open: nunca rompe el job. */
    REVIEW_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    GEMINI_REVIEW_MODEL: z.preprocess(empty, z.string().optional()),
    REVIEW_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(128).max(8192).default(2048),
    REVIEW_TIMEOUT_MS: z.coerce.number().int().min(1000).default(30_000),
    REMOTION_BROWSER_EXECUTABLE: z.preprocess(empty, z.string().optional()),
    REMOTION_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(1),
    RENDER_TIMEOUT_MS: z.coerce.number().int().min(30_000).default(600_000),
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(1),
  })
  .superRefine((env, ctx) => {
    if (env.AI_PROVIDER === 'gemini' && !env.GEMINI_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['GEMINI_API_KEY'],
        message: 'Obligatoria con AI_PROVIDER=gemini',
      });
    }
    if (env.AI_PROVIDER === 'fixture' && env.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['AI_PROVIDER'],
        message: 'El planner fixture no está permitido en producción',
      });
    }
  });
export type WorkerEnv = z.infer<typeof workerEnvSchema>;
