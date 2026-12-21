import { isAbsolute, join, resolve } from 'node:path';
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
    // Una ruta absoluta se respeta tal cual (resolve la normaliza según la plataforma).
    expect(env.STORAGE_DIR).toBe(resolve('/abs/st'));
    expect(isAbsolute(env.MUSIC_DIR)).toBe(true);
    expect(env.MUSIC_DIR.endsWith(join('assets', 'music'))).toBe(true);
  });
});
