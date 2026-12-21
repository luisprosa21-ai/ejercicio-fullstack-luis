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

const empty = (v: unknown) => (v === '' ? undefined : v);

export const apiEnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  STORAGE_DIR: repoPath('./storage'),
  APP_API_KEY: z.preprocess(empty, z.string().min(16).optional()),
  MAX_UPLOAD_MB: z.coerce.number().int().positive().max(2048).default(250),
});
export type ApiEnv = z.infer<typeof apiEnvSchema>;
