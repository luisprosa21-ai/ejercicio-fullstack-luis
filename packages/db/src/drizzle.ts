import { brandKitSchema } from '@reels/core';
import { and, desc, eq, sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import type { Job, PlanVersion, Repository, StoredBrandKit } from './repository.js';
import * as schema from './schema.js';

export type Database = PostgresJsDatabase<typeof schema>;

export function createDatabase(url: string): { db: Database; close: () => Promise<void> } {
  const client = postgres(url, { max: 10, onnotice: () => undefined });
  return { db: drizzle(client, { schema }), close: () => client.end({ timeout: 5 }) };
}

function toKit(row: schema.BrandKitRow): StoredBrandKit {
  return {
    id: row.id,
    tenantId: row.tenantId,
    name: row.name,
    // Los tokens se revalidan al leer: el jsonb nunca se usa sin pasar por Zod.
    tokens: brandKitSchema.parse(row.tokens),
    isDefault: row.isDefault,
  };
}

const toJob = (row: schema.JobRow): Job => ({ ...row });
const toPlan = (row: schema.PlanVersionRow): PlanVersion => ({ ...row });

/** Repositorio PostgreSQL con Drizzle ORM. */
export function createDrizzleRepository(db: Database): Repository {
  const { tenants, brandKits, jobs, planVersions } = schema;
  return {
    tenants: {
      async create(input) {
        const [row] = await db.insert(tenants).values(input).returning();
        return { id: row!.id, slug: row!.slug, name: row!.name };
      },
      async get(id) {
        const row = await db.query.tenants.findFirst({ where: eq(tenants.id, id) });
        return row ? { id: row.id, slug: row.slug, name: row.name } : null;
      },
      async getBySlug(slug) {
        const row = await db.query.tenants.findFirst({ where: eq(tenants.slug, slug) });
        return row ? { id: row.id, slug: row.slug, name: row.name } : null;
      },
    },
    brandKits: {
      async create({ tenantId, tokens, isDefault = false }) {
        return db.transaction(async (tx) => {
          if (isDefault) {
            await tx
              .update(brandKits)
              .set({ isDefault: false, updatedAt: new Date() })
              .where(and(eq(brandKits.tenantId, tenantId), eq(brandKits.isDefault, true)));
          }
          const [row] = await tx
            .insert(brandKits)
            .values({ tenantId, name: tokens.name, tokens, isDefault })
            .returning();
          return toKit(row!);
        });
      },
      async get(id) {
        const row = await db.query.brandKits.findFirst({ where: eq(brandKits.id, id) });
        return row ? toKit(row) : null;
      },
      async getDefault(tenantId) {
        const row = await db.query.brandKits.findFirst({
          where: and(eq(brandKits.tenantId, tenantId), eq(brandKits.isDefault, true)),
        });
        return row ? toKit(row) : null;
      },
      async list(tenantId) {
        const rows = await db.query.brandKits.findMany({ where: eq(brandKits.tenantId, tenantId) });
        return rows.map(toKit);
      },
    },
    jobs: {
      async create(input) {
        const [row] = await db.insert(jobs).values(input).returning();
        return toJob(row!);
      },
      async get(id) {
        const row = await db.query.jobs.findFirst({ where: eq(jobs.id, id) });
        return row ? toJob(row) : null;
      },
      async update(id, patch) {
        const [row] = await db
          .update(jobs)
          .set({ ...patch, updatedAt: new Date() })
          .where(eq(jobs.id, id))
          .returning();
        if (!row) throw new Error(`job inexistente: ${id}`);
        return toJob(row);
      },
    },
    plans: {
      async append(jobId, input) {
        const [row] = await db
          .insert(planVersions)
          .values({
            jobId,
            version: sql`(select coalesce(max(${planVersions.version}), 0) + 1 from ${planVersions} where ${planVersions.jobId} = ${jobId})`,
            source: input.source,
            plan: input.plan,
            promptVersion: input.promptVersion ?? null,
            model: input.model ?? null,
            usage: input.usage ?? null,
          })
          .returning();
        return toPlan(row!);
      },
      async latest(jobId, source) {
        const row = await db.query.planVersions.findFirst({
          where: source
            ? and(eq(planVersions.jobId, jobId), eq(planVersions.source, source))
            : eq(planVersions.jobId, jobId),
          orderBy: desc(planVersions.version),
        });
        return row ? toPlan(row) : null;
      },
      async list(jobId) {
        const rows = await db.query.planVersions.findMany({
          where: eq(planVersions.jobId, jobId),
          orderBy: planVersions.version,
        });
        return rows.map(toPlan);
      },
    },
  };
}
