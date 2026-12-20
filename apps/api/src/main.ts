import { REEL_JOB_NAME, REEL_QUEUE, progressEventSchema, reelJobDataSchema } from '@reels/core';
import { createDatabase, createDrizzleRepository } from '@reels/db';
import { Queue, QueueEvents } from 'bullmq';
import { buildApp } from './app.js';
import { apiEnvSchema } from './config.js';
import { createLocalHub } from './ports.js';

const env = apiEnvSchema.parse(process.env);
const connection = { url: env.REDIS_URL };
const { db, close } = createDatabase(env.DATABASE_URL);
const queue = new Queue(REEL_QUEUE, { connection });
const queueEvents = new QueueEvents(REEL_QUEUE, { connection });
const hub = createLocalHub();

// Puente BullMQ → hub en proceso → SSE.
queueEvents.on('progress', ({ data }) => {
  const parsed = progressEventSchema.safeParse(data);
  if (parsed.success) hub.publish(parsed.data);
});
queueEvents.on('failed', ({ jobId }) =>
  hub.publish({ jobId, status: 'failed', stage: 'queued', progress: 0 }),
);

const app = await buildApp({
  repo: createDrizzleRepository(db),
  queue: {
    async enqueue(jobId) {
      await queue.add(REEL_JOB_NAME, reelJobDataSchema.parse({ jobId }), {
        jobId,
        attempts: 1,
        removeOnComplete: { age: 24 * 3600 },
        removeOnFail: { age: 7 * 24 * 3600 },
      });
    },
  },
  hub,
  storageDir: env.STORAGE_DIR,
  apiKey: env.APP_API_KEY,
  maxUploadMb: env.MAX_UPLOAD_MB,
  logger: true,
});

if (env.NODE_ENV === 'production' && !env.APP_API_KEY)
  app.log.warn('APP_API_KEY no definida: API abierta');

const shutdown = async () => {
  await app.close();
  await queueEvents.close();
  await queue.close();
  await close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

await app.listen({ port: env.PORT, host: env.HOST });
