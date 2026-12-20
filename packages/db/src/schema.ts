import type { BrandKit, JobRequest, MediaSource, TokenUsage } from '@reels/core';
import { JOB_STAGES, JOB_STATUSES } from '@reels/core';
import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * `ai_raw`: salida de la pasada 1. `normalized`: plan determinista. `review_raw`: respuesta de la
 * revisión editorial (pasada 2). `reviewed`: plan con los parches de la revisión aplicados.
 */
export const PLAN_SOURCES = ['ai_raw', 'normalized', 'review_raw', 'reviewed', 'edited'] as const;
export type PlanSource = (typeof PLAN_SOURCES)[number];

export const jobStatusEnum = pgEnum('job_status', JOB_STATUSES);
export const jobStageEnum = pgEnum('job_stage', JOB_STAGES);
export const planSourceEnum = pgEnum('plan_source', PLAN_SOURCES);

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

export const tenants = pgTable('tenants', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  ...timestamps,
});

export const brandKits = pgTable(
  'brand_kits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokens: jsonb('tokens').$type<BrandKit>().notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    ...timestamps,
  },
  (t) => [
    index('brand_kits_tenant_idx').on(t.tenantId),
    uniqueIndex('brand_kits_one_default_per_tenant')
      .on(t.tenantId)
      .where(sql`${t.isDefault} = true`),
  ],
);

export interface JobErrorInfo {
  code: string;
  message: string;
}

export const jobs = pgTable(
  'jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    brandKitId: uuid('brand_kit_id').references(() => brandKits.id, { onDelete: 'set null' }),
    status: jobStatusEnum('status').notNull().default('queued'),
    stage: jobStageEnum('stage').notNull().default('queued'),
    progress: real('progress').notNull().default(0),
    input: jsonb('input').$type<JobRequest>().notNull(),
    media: jsonb('media').$type<MediaSource>().notNull(),
    outputPath: text('output_path'),
    warnings: jsonb('warnings').$type<string[]>().notNull().default([]),
    error: jsonb('error').$type<JobErrorInfo>(),
    audit: jsonb('audit').$type<Record<string, unknown>>(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index('jobs_tenant_created_idx').on(t.tenantId, t.createdAt)],
);

export const planVersions = pgTable(
  'plan_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    source: planSourceEnum('source').notNull(),
    plan: jsonb('plan').$type<unknown>().notNull(),
    promptVersion: text('prompt_version'),
    model: text('model'),
    /** Consumo de tokens de la llamada a la IA que produjo esta versión (si aplica). */
    usage: jsonb('usage').$type<TokenUsage>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('plan_versions_job_version').on(t.jobId, t.version)],
);

export type TenantRow = typeof tenants.$inferSelect;
export type BrandKitRow = typeof brandKits.$inferSelect;
export type JobRow = typeof jobs.$inferSelect;
export type PlanVersionRow = typeof planVersions.$inferSelect;
