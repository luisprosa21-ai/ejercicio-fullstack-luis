import { z } from 'zod';

/** Contrato de la cola BullMQ compartido por API (productor) y worker (consumidor). */
export const REEL_QUEUE = 'reel-jobs';
export const REEL_JOB_NAME = 'render-reel';

export const reelJobDataSchema = z.object({ jobId: z.uuid() }).strict();
export type ReelJobData = z.infer<typeof reelJobDataSchema>;
