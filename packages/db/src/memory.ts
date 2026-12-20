import { randomUUID } from 'node:crypto';
import type { Job, PlanVersion, Repository, StoredBrandKit, Tenant } from './repository.js';

/** Implementación en memoria del repositorio (tests y desarrollo sin PostgreSQL). */
export function createMemoryRepository(): Repository {
  const tenants = new Map<string, Tenant>();
  const kits = new Map<string, StoredBrandKit>();
  const jobs = new Map<string, Job>();
  const plans: PlanVersion[] = [];
  const clone = <T>(v: T): T => structuredClone(v);

  return {
    tenants: {
      async create({ slug, name }) {
        if ([...tenants.values()].some((t) => t.slug === slug))
          throw new Error(`slug duplicado: ${slug}`);
        const t = { id: randomUUID(), slug, name };
        tenants.set(t.id, t);
        return clone(t);
      },
      async get(id) {
        return clone(tenants.get(id) ?? null);
      },
      async getBySlug(slug) {
        return clone([...tenants.values()].find((t) => t.slug === slug) ?? null);
      },
    },
    brandKits: {
      async create({ tenantId, tokens, isDefault = false }) {
        if (!tenants.has(tenantId)) throw new Error('tenant inexistente');
        if (isDefault)
          for (const k of kits.values()) if (k.tenantId === tenantId) k.isDefault = false;
        const kit = { id: randomUUID(), tenantId, name: tokens.name, tokens, isDefault };
        kits.set(kit.id, kit);
        return clone(kit);
      },
      async get(id) {
        return clone(kits.get(id) ?? null);
      },
      async getDefault(tenantId) {
        return clone(
          [...kits.values()].find((k) => k.tenantId === tenantId && k.isDefault) ?? null,
        );
      },
      async list(tenantId) {
        return clone([...kits.values()].filter((k) => k.tenantId === tenantId));
      },
    },
    jobs: {
      async create(input) {
        const now = new Date();
        const job: Job = {
          id: input.id ?? randomUUID(),
          tenantId: input.tenantId,
          brandKitId: input.brandKitId,
          status: 'queued',
          stage: 'queued',
          progress: 0,
          input: input.input,
          media: input.media,
          outputPath: null,
          warnings: [],
          error: null,
          audit: null,
          createdAt: now,
          updatedAt: now,
          startedAt: null,
          finishedAt: null,
        };
        jobs.set(job.id, job);
        return clone(job);
      },
      async get(id) {
        return clone(jobs.get(id) ?? null);
      },
      async update(id, patch) {
        const job = jobs.get(id);
        if (!job) throw new Error(`job inexistente: ${id}`);
        Object.assign(job, patch, { updatedAt: new Date() });
        return clone(job);
      },
    },
    plans: {
      async append(jobId, input) {
        const version = plans.filter((p) => p.jobId === jobId).length + 1;
        const row: PlanVersion = {
          id: randomUUID(),
          jobId,
          version,
          source: input.source,
          plan: input.plan,
          promptVersion: input.promptVersion ?? null,
          model: input.model ?? null,
          usage: input.usage ?? null,
          createdAt: new Date(),
        };
        plans.push(row);
        return clone(row);
      },
      async latest(jobId, source) {
        const rows = plans.filter((p) => p.jobId === jobId && (!source || p.source === source));
        return clone(rows[rows.length - 1] ?? null);
      },
      async list(jobId) {
        return clone(plans.filter((p) => p.jobId === jobId));
      },
    },
  };
}
