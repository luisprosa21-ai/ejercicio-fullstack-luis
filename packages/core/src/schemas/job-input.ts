import { z } from 'zod';
import { sanitizeNote } from '../rules/note.js';
import { styleIdSchema } from '../vocab.js';
import { propertyFactsSchema } from './property.js';

export const NOTE_LIMITS = { min: 10, max: 3000 } as const;

/** Nota libre del comercial (siempre `note`). Se sanea antes de validar longitud. */
export const noteSchema = z
  .string()
  .transform(sanitizeNote)
  .pipe(z.string().min(NOTE_LIMITS.min).max(NOTE_LIMITS.max));

/** Payload JSON del POST /v1/jobs (acompaña a los ficheros multipart). */
export const jobRequestSchema = z
  .object({
    facts: propertyFactsSchema.default({}),
    note: noteSchema.optional(),
    style: z.union([z.literal('auto'), styleIdSchema]).default('auto'),
    brandKitId: z.uuid().optional(),
    tenantId: z.uuid().optional(),
  })
  .strict()
  .refine((r) => r.note !== undefined || Object.keys(r.facts).length > 0, {
    message: 'Se necesita una nota (`note`) o al menos un dato estructurado (`facts`)',
    path: ['note'],
  });
export type JobRequest = z.infer<typeof jobRequestSchema>;
export type JobRequestInput = z.input<typeof jobRequestSchema>;

export const JOB_STATUSES = ['queued', 'processing', 'done', 'failed'] as const;
export const jobStatusSchema = z.enum(JOB_STATUSES);
export type JobStatus = z.infer<typeof jobStatusSchema>;

export const JOB_STAGES = [
  'queued',
  'probe',
  'analyze',
  'plan',
  'prepare',
  'render',
  'loudnorm',
  'audit',
  'done',
] as const;
export const jobStageSchema = z.enum(JOB_STAGES);
export type JobStage = z.infer<typeof jobStageSchema>;

/** Evento de progreso (SSE y BullMQ comparten este contrato). */
export const progressEventSchema = z
  .object({
    jobId: z.string(),
    status: jobStatusSchema,
    stage: jobStageSchema,
    progress: z.number().min(0).max(1),
    message: z.string().optional(),
  })
  .strict();
export type ProgressEvent = z.infer<typeof progressEventSchema>;
