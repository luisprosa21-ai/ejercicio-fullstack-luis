import { REEL_QUEUE, progressEventSchema, reelJobDataSchema } from '@reels/core';
import { createDatabase, createDrizzleRepository } from '@reels/db';
import { Worker } from 'bullmq';
import { createFixturePlanner } from './ai/fixture.js';
import { createGeminiPlanner } from './ai/gemini.js';
import { workerEnvSchema } from './config.js';
import { toolsAvailable } from './ffmpeg/index.js';
import { runReelJob } from './pipeline.js';
import { createRemotionRenderer } from './render/remotion.js';

const env = workerEnvSchema.parse(process.env);
if (!(await toolsAvailable())) throw new Error('ffmpeg/ffprobe no están en el PATH');

const { db, close } = createDatabase(env.DATABASE_URL);
const repo = createDrizzleRepository(db);
const planner =
  env.AI_PROVIDER === 'fixture'
    ? createFixturePlanner()
    : createGeminiPlanner({
        apiKey: env.GEMINI_API_KEY!,
        model: env.GEMINI_MODEL,
        thinkingLevel: env.GEMINI_THINKING_LEVEL,
        videoFps: env.GEMINI_VIDEO_FPS,
        fileTimeoutMs: env.GEMINI_FILE_TIMEOUT_MS,
        reviewModel: env.GEMINI_REVIEW_MODEL,
        reviewMaxOutputTokens: env.REVIEW_MAX_OUTPUT_TOKENS,
      });
const renderer = createRemotionRenderer({
  browserExecutable: env.REMOTION_BROWSER_EXECUTABLE,
  concurrency: env.REMOTION_CONCURRENCY,
  timeoutMs: env.RENDER_TIMEOUT_MS,
});

const worker = new Worker(
  REEL_QUEUE,
  async (job, _token, signal) => {
    const { jobId } = reelJobDataSchema.parse(job.data);
    await runReelJob(
      jobId,
      {
        repo,
        planner,
        renderer,
        storageDir: env.STORAGE_DIR,
        musicDir: env.MUSIC_DIR,
        review: { enabled: env.REVIEW_ENABLED, timeoutMs: env.REVIEW_TIMEOUT_MS },
        report: (event) => job.updateProgress(progressEventSchema.parse(event)),
        log: (m) => console.log(m),
      },
      signal,
    );
  },
  {
    connection: { url: env.REDIS_URL, maxRetriesPerRequest: null },
    concurrency: env.WORKER_CONCURRENCY,
    lockDuration: 120_000,
  },
);

worker.on('failed', (job, err) =>
  console.error(`job ${job?.data?.jobId ?? '?'} falló: ${err.message}`),
);
console.log(`worker escuchando "${REEL_QUEUE}" (IA: ${env.AI_PROVIDER})`);

async function shutdown() {
  await worker.close();
  await close();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
