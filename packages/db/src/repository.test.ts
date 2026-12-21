import { DEFAULT_BRAND_KIT, type MediaSource } from '@reels/core';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, createDrizzleRepository } from './drizzle.js';
import { createMemoryRepository } from './memory.js';
import { runMigrations } from './migrate.js';
import { ensureTenant, type Repository } from './repository.js';

const media: MediaSource = {
  kind: 'video',
  video: { path: '/tmp/in.mp4', originalName: 'in.mp4', mimeType: 'video/mp4', sizeBytes: 10 },
};

/** Contrato común: cualquier implementación de Repository debe pasarlo. */
function contract(name: string, getRepo: () => Repository) {
  describe(`Repository contract: ${name}`, () => {
    it('crea tenant idempotente y brand kit por defecto único', async () => {
      const repo = getRepo();
      const slug = `t-${randomUUID().slice(0, 8)}`;
      const t = await ensureTenant(repo, slug, 'Agencia');
      expect((await ensureTenant(repo, slug, 'Agencia')).id).toBe(t.id);
      const a = await repo.brandKits.create({
        tenantId: t.id,
        tokens: DEFAULT_BRAND_KIT,
        isDefault: true,
      });
      const b = await repo.brandKits.create({
        tenantId: t.id,
        tokens: { ...DEFAULT_BRAND_KIT, name: 'Otra' },
        isDefault: true,
      });
      expect((await repo.brandKits.getDefault(t.id))?.id).toBe(b.id);
      expect((await repo.brandKits.get(a.id))?.isDefault).toBe(false);
      expect(await repo.brandKits.list(t.id)).toHaveLength(2);
    });

    it('gestiona el ciclo de vida de un job y versiona planes', async () => {
      const repo = getRepo();
      const t = await ensureTenant(repo, `t-${randomUUID().slice(0, 8)}`, 'Agencia');
      const job = await repo.jobs.create({
        tenantId: t.id,
        brandKitId: null,
        input: { facts: { rooms: 2 }, style: 'auto' },
        media,
      });
      expect(job).toMatchObject({ status: 'queued', stage: 'queued', progress: 0, warnings: [] });
      const updated = await repo.jobs.update(job.id, {
        status: 'processing',
        stage: 'render',
        progress: 0.5,
        warnings: ['aviso'],
      });
      expect(updated).toMatchObject({ status: 'processing', stage: 'render', warnings: ['aviso'] });

      await repo.plans.append(job.id, {
        source: 'ai_raw',
        plan: { a: 1 },
        promptVersion: '2.0.0',
        model: 'm',
      });
      const v2 = await repo.plans.append(job.id, { source: 'normalized', plan: { b: 2 } });
      expect(v2.version).toBe(2);
      expect((await repo.plans.latest(job.id))?.plan).toEqual({ b: 2 });
      expect((await repo.plans.latest(job.id, 'ai_raw'))?.promptVersion).toBe('2.0.0');
      expect(await repo.plans.list(job.id)).toHaveLength(2);
      await expect(repo.jobs.update(randomUUID(), { progress: 1 })).rejects.toThrow();
    });
  });
}

contract('memory', () => createMemoryRepository());

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
async function reachable(u: string | undefined): Promise<boolean> {
  if (!u) return false;
  const sql = postgres(u, { connect_timeout: 2, max: 1, onnotice: () => undefined });
  try {
    await sql`select 1`;
    return true;
  } catch {
    return false;
  } finally {
    await sql.end({ timeout: 1 });
  }
}
const pgAvailable = await reachable(url);

describe.runIf(pgAvailable)('PostgreSQL', () => {
  let close: () => Promise<void> = async () => undefined;
  let repo: Repository;
  beforeAll(async () => {
    await runMigrations(url!);
    const conn = createDatabase(url!);
    close = conn.close;
    repo = createDrizzleRepository(conn.db);
  });
  afterAll(() => close());
  contract('drizzle', () => repo);
});
