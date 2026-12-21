import type {
  BrandKit,
  JobRequest,
  JobStage,
  JobStatus,
  MediaSource,
  TokenUsage,
} from '@reels/core';
import type { JobErrorInfo, PlanSource } from './schema.js';

export interface Tenant {
  id: string;
  slug: string;
  name: string;
}

export interface StoredBrandKit {
  id: string;
  tenantId: string;
  name: string;
  tokens: BrandKit;
  isDefault: boolean;
}

export interface Job {
  id: string;
  tenantId: string;
  brandKitId: string | null;
  status: JobStatus;
  stage: JobStage;
  progress: number;
  input: JobRequest;
  media: MediaSource;
  outputPath: string | null;
  warnings: string[];
  error: JobErrorInfo | null;
  audit: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

export interface NewJob {
  id?: string;
  tenantId: string;
  brandKitId: string | null;
  input: JobRequest;
  media: MediaSource;
}

export type JobPatch = Partial<
  Pick<
    Job,
    | 'status'
    | 'stage'
    | 'progress'
    | 'outputPath'
    | 'warnings'
    | 'error'
    | 'audit'
    | 'startedAt'
    | 'finishedAt'
  >
>;

export interface PlanVersion {
  id: string;
  jobId: string;
  version: number;
  source: PlanSource;
  plan: unknown;
  promptVersion: string | null;
  model: string | null;
  usage: TokenUsage | null;
  createdAt: Date;
}

export interface NewPlanVersion {
  source: PlanSource;
  plan: unknown;
  promptVersion?: string | null;
  model?: string | null;
  usage?: TokenUsage | null;
}

/** Puerto de persistencia: API y worker dependen de esta interfaz, no de Drizzle. */
export interface Repository {
  tenants: {
    create(input: { slug: string; name: string }): Promise<Tenant>;
    get(id: string): Promise<Tenant | null>;
    getBySlug(slug: string): Promise<Tenant | null>;
  };
  brandKits: {
    create(input: {
      tenantId: string;
      tokens: BrandKit;
      isDefault?: boolean;
    }): Promise<StoredBrandKit>;
    get(id: string): Promise<StoredBrandKit | null>;
    getDefault(tenantId: string): Promise<StoredBrandKit | null>;
    list(tenantId: string): Promise<StoredBrandKit[]>;
  };
  jobs: {
    create(input: NewJob): Promise<Job>;
    get(id: string): Promise<Job | null>;
    update(id: string, patch: JobPatch): Promise<Job>;
  };
  plans: {
    append(jobId: string, input: NewPlanVersion): Promise<PlanVersion>;
    latest(jobId: string, source?: PlanSource): Promise<PlanVersion | null>;
    list(jobId: string): Promise<PlanVersion[]>;
  };
}

/** Garantiza el tenant por defecto (desarrollo y despliegues mono-cliente). */
export async function ensureTenant(repo: Repository, slug: string, name: string): Promise<Tenant> {
  return (await repo.tenants.getBySlug(slug)) ?? repo.tenants.create({ slug, name });
}
