import { reelPlanSchema, type MediaSource, type ProgressEvent } from '@reels/core';
import { createMemoryRepository, ensureTenant, type Repository } from '@reels/db';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createFixturePlanner } from './ai/fixture.js';
import { AiError, type Planner } from './ai/planner.js';
import { probe, runTool, toolsAvailable } from './ffmpeg/index.js';
import { classifyError, runReelJob } from './pipeline.js';
import { createRemotionRenderer, type ReelRenderer } from './render/remotion.js';

const hasFfmpeg = await toolsAvailable();
const MUSIC_DIR = resolve(import.meta.dirname, '../../../assets/music');
const CHROME = process.env.REMOTION_BROWSER_EXECUTABLE;
const renderTests = process.env.RUN_RENDER_TESTS === '1';

/** Renderer de prueba: genera con FFmpeg un MP4 de la duración exacta del plan (sin Chrome). */
function ffmpegFakeRenderer(): ReelRenderer & { props: unknown[] } {
  const props: unknown[] = [];
  return {
    props,
    async render({ props: p, output, onProgress }) {
      props.push(p);
      const frames =
        p.clips.reduce((a, c, i) => a + c.durationInFrames - (i ? c.transitionInFrames : 0), 0) +
        90;
      await runTool('ffmpeg', [
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        `testsrc2=size=1080x1920:rate=30`,
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=330:sample_rate=48000',
        '-frames:v',
        String(frames),
        '-shortest',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        output,
      ]);
      onProgress?.(1);
    },
  };
}

async function setup(media: MediaSource, repo: Repository) {
  const tenant = await ensureTenant(repo, 'default', 'Default');
  return repo.jobs.create({
    tenantId: tenant.id,
    brandKitId: null,
    input: {
      facts: { rooms: 3, bathrooms: 2, price: 245000 },
      note: 'Piso en Valencia con terraza',
      style: 'auto',
    },
    media,
  });
}

describe('classifyError', () => {
  it('conserva el código de cada familia de error', () => {
    expect(classifyError(new AiError('AI_TIMEOUT', 'x')).code).toBe('AI_TIMEOUT');
    expect(classifyError(new Error('boom'))).toEqual({ code: 'INTERNAL_ERROR', message: 'boom' });
  });
});

describe.runIf(hasFfmpeg)('pipeline (FFmpeg real, renderer simulado)', () => {
  const storage = mkdtempSync(join(tmpdir(), 'reels-storage-'));
  const inputs = join(storage, 'fixtures');
  const video = join(inputs, 'tour.mp4');
  const photos = [0, 1, 2, 3].map((i) => join(inputs, `p${i}.jpg`));

  beforeAll(async () => {
    mkdirSync(inputs, { recursive: true });
    await runTool('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=1280x720:rate=30:duration=20',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      video,
    ]);
    for (const [i, p] of photos.entries()) {
      await runTool('ffmpeg', [
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        `testsrc2=size=1600x1200:rate=1`,
        '-vf',
        `hue=h=${i * 60}`,
        '-frames:v',
        '1',
        p,
      ]);
    }
  });

  it('vídeo: completa todas las etapas, versiona planes y audita', async () => {
    const repo = createMemoryRepository();
    const job = await setup(
      {
        kind: 'video',
        video: { path: video, originalName: 'tour.mp4', mimeType: 'video/mp4', sizeBytes: 1 },
      },
      repo,
    );
    const events: ProgressEvent[] = [];
    const renderer = ffmpegFakeRenderer();
    await runReelJob(job.id, {
      repo,
      planner: createFixturePlanner(),
      renderer,
      storageDir: storage,
      musicDir: MUSIC_DIR,
      report: (e) => void events.push(e),
    });

    const done = (await repo.jobs.get(job.id))!;
    expect(done).toMatchObject({ status: 'done', stage: 'done', progress: 1, error: null });
    expect(existsSync(done.outputPath!)).toBe(true);
    const out = await probe(done.outputPath!);
    expect(out).toMatchObject({ width: 1080, height: 1920, hasAudio: true });
    expect(existsSync(join(storage, 'jobs', job.id, 'proxy.mp4'))).toBe(true);

    const plans = await repo.plans.list(job.id);
    expect(plans.map((p) => p.source)).toEqual(['ai_raw', 'normalized']);
    const plan = reelPlanSchema.parse(plans[1]!.plan);
    expect(plan.property).toMatchObject({ rooms: 3, bathrooms: 2, price: 245000 });
    expect(plan.endCard.detailsLine).toContain('245.000 €');
    expect(plans[0]!.promptVersion).toMatch(/^\d+\.\d+\.\d+$/);

    const stages = [...new Set(events.map((e) => e.stage))];
    expect(stages).toEqual([
      'probe',
      'analyze',
      'plan',
      'prepare',
      'render',
      'loudnorm',
      'audit',
      'done',
    ]);
    const progress = events.map((e) => e.progress);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect((done.audit as { integratedLufs: number }).integratedLufs).toBeCloseTo(-14, 0);
    const props = renderer.props[0] as { clips: { src: string }[]; musicSrc: string };
    expect(props.clips[0]!.src).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/clip_0\.mp4$/);
    expect(props.musicSrc).toMatch(/music\.mp3$/);
  });

  it('fotos: prepara las fotos etalonadas y usa la foto hero de fondo en la end card', async () => {
    const repo = createMemoryRepository();
    const job = await setup(
      {
        kind: 'photos',
        photos: photos.map((p, i) => ({
          path: p,
          originalName: `p${i}.jpg`,
          mimeType: 'image/jpeg' as const,
          sizeBytes: 1,
        })),
      },
      repo,
    );
    const renderer = ffmpegFakeRenderer();
    await runReelJob(job.id, {
      repo,
      planner: createFixturePlanner(),
      renderer,
      storageDir: storage,
      musicDir: MUSIC_DIR,
    });
    expect((await repo.jobs.get(job.id))!.status).toBe('done');
    const props = renderer.props[0] as {
      clips: { kind: string; kenBurns: string }[];
      endCard: { backgroundSrc: string };
    };
    expect(props.clips.every((c) => c.kind === 'photo')).toBe(true);
    expect(props.endCard.backgroundSrc).toMatch(/photo_\d+\.jpg$/);
    expect(existsSync(join(storage, 'jobs', job.id, 'work', 'photo_0.jpg'))).toBe(true);
  });

  const videoMedia = (): MediaSource => ({
    kind: 'video',
    video: { path: video, originalName: 'tour.mp4', mimeType: 'video/mp4', sizeBytes: 1 },
  });

  /** Planner fixture (hook `hero`) cuya revisión propone un reorder con `swap` sobre el orden visto. */
  function reorderPlanner(swap: (order: number[]) => void): Planner {
    const base = createFixturePlanner();
    return {
      generate: (req) => base.generate(req),
      async review({ prompt }) {
        const seen = JSON.parse(prompt.user) as { clips: { i: number }[] };
        const order = seen.clips.map((c) => c.i);
        swap(order);
        return {
          raw: { approved: false, patches: [{ op: 'reorder', order }] },
          model: 'fake-review',
          usage: { promptTokens: 300, outputTokens: 20, thoughtsTokens: 0, totalTokens: 320 },
        };
      },
    };
  }

  it('revisión: aplica un reorder que respeta el hook, versiona review_raw/reviewed y renderiza el plan revisado', async () => {
    const repo = createMemoryRepository();
    const job = await setup(videoMedia(), repo);
    const renderer = ffmpegFakeRenderer();
    await runReelJob(job.id, {
      repo,
      planner: reorderPlanner((o) => ([o[1], o[2]] = [o[2]!, o[1]!])),
      renderer,
      storageDir: storage,
      musicDir: MUSIC_DIR,
      review: { enabled: true, timeoutMs: 5000 },
    });
    const done = (await repo.jobs.get(job.id))!;
    expect(done.status).toBe('done');
    const plans = await repo.plans.list(job.id);
    expect(plans.map((p) => p.source)).toEqual(['ai_raw', 'normalized', 'review_raw', 'reviewed']);
    expect(plans[2]!.usage).toMatchObject({ totalTokens: 320 });
    const normalized = reelPlanSchema.parse(plans[1]!.plan);
    const reviewed = reelPlanSchema.parse(plans[3]!.plan);
    expect(reviewed.clips.map((c) => c.room).slice(0, 3)).toEqual(
      [0, 2, 1].map((i) => normalized.clips[i]!.room),
    );
    expect(reviewed.hookTitle).toBe(normalized.hookTitle);
    const props = renderer.props[0] as {
      clips: { transitionIn: string; transitionInFrames: number; title: string }[];
    };
    expect(props.clips[0]).toMatchObject({ transitionIn: 'cut', transitionInFrames: 0 });
    expect(props.clips[0]!.title).toBe(reviewed.hookTitle);
    expect(done.warnings.some((w) => w.startsWith('revisión: nuevo orden 0,2,1'))).toBe(true);
  });

  it('revisión: un reorder que sustituye un hook hero se descarta y se renderiza el plan normalizado', async () => {
    const repo = createMemoryRepository();
    const job = await setup(videoMedia(), repo);
    await runReelJob(job.id, {
      repo,
      planner: reorderPlanner((o) => ([o[0], o[1]] = [o[1]!, o[0]!])),
      renderer: ffmpegFakeRenderer(),
      storageDir: storage,
      musicDir: MUSIC_DIR,
      review: { enabled: true, timeoutMs: 5000 },
    });
    const done = (await repo.jobs.get(job.id))!;
    expect(done.status).toBe('done');
    expect((await repo.plans.list(job.id)).map((p) => p.source)).toEqual([
      'ai_raw',
      'normalized',
      'review_raw',
    ]);
    expect(done.warnings.some((w) => /reorder descartado.*hook actual ya es hero/.test(w))).toBe(
      true,
    );
  });

  it('revisión fail-open: un error de la pasada 2 no rompe el job y deja aviso', async () => {
    const repo = createMemoryRepository();
    const job = await setup(videoMedia(), repo);
    const base = createFixturePlanner();
    const planner: Planner = {
      generate: (req) => base.generate(req),
      review: () => Promise.reject(new AiError('AI_TRUNCATED', 'cortada')),
    };
    await runReelJob(job.id, {
      repo,
      planner,
      renderer: ffmpegFakeRenderer(),
      storageDir: storage,
      musicDir: MUSIC_DIR,
      review: { enabled: true, timeoutMs: 5000 },
    });
    const done = (await repo.jobs.get(job.id))!;
    expect(done.status).toBe('done');
    expect(done.warnings).toContain('revisión editorial omitida (AI_TRUNCATED): cortada');
    expect((await repo.plans.list(job.id)).map((p) => p.source)).toEqual(['ai_raw', 'normalized']);
  });

  it('revisión fail-open: timeout y respuesta fuera de esquema', async () => {
    const base = createFixturePlanner();
    for (const [review, expected] of [
      [() => new Promise<never>(() => undefined), 'revisión editorial omitida (AI_TIMEOUT)'],
      [
        async () => ({ raw: { approved: 'quizá' }, model: 'x' }),
        'revisión editorial descartada: respuesta fuera de esquema',
      ],
    ] as const) {
      const repo = createMemoryRepository();
      const job = await setup(videoMedia(), repo);
      await runReelJob(job.id, {
        repo,
        planner: { generate: (req) => base.generate(req), review },
        renderer: ffmpegFakeRenderer(),
        storageDir: storage,
        musicDir: MUSIC_DIR,
        review: { enabled: true, timeoutMs: 200 },
      });
      const done = (await repo.jobs.get(job.id))!;
      expect(done.status).toBe('done');
      expect(done.warnings.some((w) => w.startsWith(expected))).toBe(true);
    }
  });

  it('un fallo de IA deja el job en failed con su código real', async () => {
    const repo = createMemoryRepository();
    const job = await setup(
      {
        kind: 'video',
        video: { path: video, originalName: 'tour.mp4', mimeType: 'video/mp4', sizeBytes: 1 },
      },
      repo,
    );
    const planner: Planner = {
      generate: () => Promise.reject(new AiError('AI_TIMEOUT', 'Gemini tardó demasiado')),
    };
    await expect(
      runReelJob(job.id, {
        repo,
        planner,
        renderer: ffmpegFakeRenderer(),
        storageDir: storage,
        musicDir: MUSIC_DIR,
      }),
    ).rejects.toThrow();
    expect(await repo.jobs.get(job.id)).toMatchObject({
      status: 'failed',
      stage: 'analyze',
      error: { code: 'AI_TIMEOUT' },
    });
  });

  it.runIf(renderTests)(
    'E2E con Remotion real (RUN_RENDER_TESTS=1)',
    async () => {
      const repo = createMemoryRepository();
      const job = await setup(
        {
          kind: 'video',
          video: { path: video, originalName: 'tour.mp4', mimeType: 'video/mp4', sizeBytes: 1 },
        },
        repo,
      );
      const renderer = createRemotionRenderer({ browserExecutable: CHROME, concurrency: 2 });
      await runReelJob(job.id, {
        repo,
        planner: createFixturePlanner(),
        renderer,
        storageDir: storage,
        musicDir: MUSIC_DIR,
        log: console.log,
      });
      const done = (await repo.jobs.get(job.id))!;
      expect(done.status).toBe('done');
      expect(await probe(done.outputPath!)).toMatchObject({
        width: 1080,
        height: 1920,
        hasAudio: true,
      });
    },
    600_000,
  );
});
