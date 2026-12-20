import { describe, expect, it } from 'vitest';
import { workerEnvSchema } from './config.js';

describe('workerEnvSchema', () => {
  it('exige GEMINI_API_KEY con el proveedor gemini', () => {
    expect(workerEnvSchema.safeParse({ DATABASE_URL: 'postgres://x' }).success).toBe(false);
    expect(
      workerEnvSchema.safeParse({ DATABASE_URL: 'postgres://x', GEMINI_API_KEY: 'k' }).success,
    ).toBe(true);
  });
  it('prohíbe el planner fixture en producción', () => {
    const r = workerEnvSchema.safeParse({
      DATABASE_URL: 'postgres://x',
      AI_PROVIDER: 'fixture',
      NODE_ENV: 'production',
    });
    expect(r.success).toBe(false);
  });
  it('resuelve rutas relativas desde la raíz del monorepo', () => {
    const env = workerEnvSchema.parse({
      DATABASE_URL: 'postgres://x',
      AI_PROVIDER: 'fixture',
      STORAGE_DIR: '/abs/st',
    });
    expect(env.STORAGE_DIR).toBe('/abs/st');
    expect(env.MUSIC_DIR).toMatch(/\/assets\/music$/);
    expect(env.MUSIC_DIR.startsWith('/')).toBe(true);
  });
});
