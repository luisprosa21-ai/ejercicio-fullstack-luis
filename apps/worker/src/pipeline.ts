import {
  DEFAULT_BRAND_KIT,
  FPS,
  MUSIC_CATALOG,
  PlanValidationError,
  STYLES,
  aiPhotoPlanSchema,
  aiVideoPlanSchema,
  applyReviewPatches,
  findTrack,
  normalizePlan,
  projectPlanForReview,
  reviewResultSchema,
  planToProps,
  propsDurationInFrames,
  type BrandKit,
  type JobStage,
  type MediaSource,
  type ProgressEvent,
  type ReelPlan,
} from '@reels/core';
import type { Job, Repository } from '@reels/db';
import { buildPrompt, buildReviewPrompt } from '@reels/prompts';
import { copyFile, mkdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { AiError, type AnalysisMedia, type Planner } from './ai/planner.js';
import {
  ToolkitError,
  analysisPhotoArgs,
  auditReel,
  endCardFrameArgs,
  faststartArgs,
  normalizeLoudness,
  preparePhotoArgs,
  preprocessClipArgs,
  probe,
  proxyArgs,
  runTool,
  type ProbeResult,
  type ToolRunner,
} from './ffmpeg/index.js';
import { serveDirectory } from './render/asset-server.js';
import { RenderError, type ReelRenderer } from './render/remotion.js';

export interface PipelineDeps {
  repo: Repository;
  planner: Planner;
  renderer: ReelRenderer;
  runner?: ToolRunner;
  /** Raíz de almacenamiento compartida con la API. */
  storageDir: string;
  musicDir: string;
  /** Segunda pasada de crítica editorial (`reviewPlan`). Desactivada si se omite. */
  review?: { enabled: boolean; timeoutMs: number };
  /** Publica progreso (BullMQ → SSE). */
  report?: (event: ProgressEvent) => Promise<void> | void;
  log?: (message: string) => void;
}

export function jobDir(storageDir: string, jobId: string): string {
  return resolve(storageDir, 'jobs', jobId);
}

export interface ClassifiedError {
  code: string;
  message: string;
}

/** Errores tipados con su causa real (v1 colapsaba todo en PROCESSING_ERROR). */
export function classifyError(err: unknown): ClassifiedError {
  if (err instanceof AiError) return { code: err.code, message: err.message };
  if (err instanceof PlanValidationError) return { code: 'AI_SCHEMA', message: err.message };
  if (err instanceof ToolkitError) return { code: 'FFMPEG_ERROR', message: err.message };
  if (err instanceof RenderError) return { code: 'RENDER_ERROR', message: err.message };
  return { code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) };
}

const STAGE_PROGRESS: Record<JobStage, number> = {
  queued: 0,
  probe: 0.05,
  analyze: 0.1,
  plan: 0.3,
  prepare: 0.35,
  render: 0.45,
  loudnorm: 0.92,
  audit: 0.96,
  done: 1,
};

async function resolveBrandKit(repo: Repository, job: Job): Promise<BrandKit> {
  const kit = job.brandKitId
    ? await repo.brandKits.get(job.brandKitId)
    : await repo.brandKits.getDefault(job.tenantId);
  return kit?.tokens ?? DEFAULT_BRAND_KIT;
}

function availableMusic(musicDir: string): Set<string> {
  return new Set(
    MUSIC_CATALOG.filter((t) => existsSync(resolve(musicDir, t.file))).map((t) => t.id),
  );
}

/**
 * Orquesta un job de principio a fin:
 * probe → analyze (Gemini) → plan (core) → prepare (FFmpeg) → render (Remotion) → loudnorm → audit.
 */
export async function runReelJob(
  jobId: string,
  deps: PipelineDeps,
  signal?: AbortSignal,
): Promise<void> {
  const { repo } = deps;
  const run = deps.runner ?? runTool;
  const log = deps.log ?? (() => undefined);
  const job = await repo.jobs.get(jobId);
  if (!job) throw new Error(`job inexistente: ${jobId}`);
  const dir = jobDir(deps.storageDir, jobId);
  const work = join(dir, 'work');
  await mkdir(work, { recursive: true });
  const warnings: string[] = [...job.warnings];

  // Las actualizaciones se encadenan para que nunca lleguen desordenadas (p. ej. progreso de render).
  let chain: Promise<void> = Promise.resolve();
  const stage = (s: JobStage, progress = STAGE_PROGRESS[s], message?: string): Promise<void> =>
    (chain = chain.then(async () => {
      await repo.jobs.update(jobId, { status: 'processing', stage: s, progress, warnings });
      await deps.report?.({
        jobId,
        status: 'processing',
        stage: s,
        progress,
        ...(message ? { message } : {}),
      });
      log(
        `[${jobId.slice(0, 8)}] ${s} ${Math.round(progress * 100)}%${message ? ` ${message}` : ''}`,
      );
    }));

  try {
    await repo.jobs.update(jobId, { status: 'processing', startedAt: new Date(), error: null });
    const media: MediaSource = job.media;
    const brandKit = await resolveBrandKit(repo, job);

    // 1) Probe
    await stage('probe');
    let probed: ProbeResult | null = null;
    let analysis: AnalysisMedia;
    if (media.kind === 'video') {
      probed = await probe(media.video.path, run);
      if (probed.hdr)
        warnings.push(
          'vídeo HDR (HLG/PQ): sin tonemapping en v2, los colores pueden verse lavados',
        );
      analysis = {
        kind: 'video',
        path: media.video.path,
        mimeType: media.video.mimeType,
        durationSec: probed.durationSec,
      };
    } else {
      const photos = [];
      for (const [i, p] of media.photos.entries()) {
        const out = join(work, `ai_photo_${i}.jpg`);
        await run('ffmpeg', analysisPhotoArgs(p.path, out), { timeoutMs: 60_000 });
        photos.push({ path: out, mimeType: 'image/jpeg' });
      }
      analysis = { kind: 'photos', photos };
    }

    // 2) Analyze
    await stage('analyze');
    const music = availableMusic(deps.musicDir);
    const forcedStyle = job.input.style === 'auto' ? null : job.input.style;
    const prompt = buildPrompt({
      media:
        analysis.kind === 'video'
          ? { kind: 'video', durationSec: analysis.durationSec }
          : { kind: 'photos', photoCount: analysis.photos.length },
      style: job.input.style,
      facts: job.input.facts,
      note: job.input.note,
      brand: {
        agencyName: brandKit.name,
        ctaText: brandKit.ctaText,
        showPrice: brandKit.showPrice,
      },
      music: MUSIC_CATALOG.filter((t) => music.has(t.id)),
    });
    const ai = await deps.planner.generate({
      media: analysis,
      prompt,
      ...(signal ? { signal } : {}),
    });
    await repo.plans.append(jobId, {
      source: 'ai_raw',
      plan: ai.raw,
      promptVersion: prompt.version,
      model: ai.model,
      usage: ai.usage ?? null,
    });

    // 3) Plan determinista
    await stage('plan');
    const normalized: ReelPlan = normalizePlan(ai.raw, {
      mediaKind: media.kind,
      ...(probed
        ? { durationSec: probed.durationSec }
        : { photoCount: analysis.kind === 'photos' ? analysis.photos.length : 0 }),
      facts: job.input.facts,
      note: job.input.note,
      brandKit,
      forcedStyle,
      availableMusicIds: music,
    });
    warnings.push(...normalized.warnings);
    await repo.plans.append(jobId, {
      source: 'normalized',
      plan: normalized,
      promptVersion: prompt.version,
      model: ai.model,
    });

    // 3b) Revisión editorial (pasada 2, solo texto). Fail-open: ante cualquier fallo se
    //     sigue con el plan normalizado y queda un aviso.
    let plan: ReelPlan = normalized;
    const review = deps.planner.review?.bind(deps.planner);
    if (deps.review?.enabled && review) {
      await stage('plan', STAGE_PROGRESS.plan + 0.02, 'revisión editorial');
      const aiParsed = (media.kind === 'video' ? aiVideoPlanSchema : aiPhotoPlanSchema).safeParse(
        ai.raw,
      );
      const heroItems = aiParsed.success
        ? aiParsed.data.valueInventory.filter((v) => v.hero).map((v) => v.item)
        : [];
      const reviewPrompt = buildReviewPrompt(projectPlanForReview(normalized, { heroItems }));
      const timeout = AbortSignal.timeout(deps.review.timeoutMs);
      const reviewSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
      try {
        const res = await Promise.race([
          review({ prompt: reviewPrompt, signal: reviewSignal }),
          new Promise<never>((_, reject) =>
            reviewSignal.addEventListener('abort', () =>
              reject(new AiError('AI_TIMEOUT', 'la revisión superó el tiempo máximo')),
            ),
          ),
        ]);
        await repo.plans.append(jobId, {
          source: 'review_raw',
          plan: res.raw,
          promptVersion: reviewPrompt.version,
          model: res.model,
          usage: res.usage ?? null,
        });
        const parsed = reviewResultSchema.safeParse(res.raw);
        if (!parsed.success) {
          warnings.push('revisión editorial descartada: respuesta fuera de esquema');
        } else {
          const out = applyReviewPatches(normalized, parsed.data, {
            note: job.input.note,
            heroItems,
          });
          warnings.push(...out.applied, ...out.warnings);
          if (out.applied.length > 0) {
            plan = out.plan;
            await repo.plans.append(jobId, {
              source: 'reviewed',
              plan,
              promptVersion: reviewPrompt.version,
              model: res.model,
            });
          }
        }
      } catch (err) {
        if (signal?.aborted) throw err;
        const { code, message } = classifyError(err);
        warnings.push(`revisión editorial omitida (${code}): ${message}`);
      }
    }

    // 4) Preparación de assets (FFmpeg toolkit)
    await stage('prepare');
    const style = STYLES[plan.visualStyle];
    let endCardBg: string | null = null;
    const heroIndex = Math.max(
      0,
      plan.clips.findIndex((c, i) => i > 0 && c.importance === 'hero'),
    );
    if (media.kind === 'video' && probed) {
      for (const [i, clip] of plan.clips.entries()) {
        if (clip.kind !== 'video') continue;
        await run(
          'ffmpeg',
          preprocessClipArgs({
            input: media.video.path,
            output: join(work, `clip_${i}.mp4`),
            startSec: clip.startSec,
            durationSec: clip.endSec - clip.startSec,
            isVertical: probed.isVertical,
            grade: style.grade,
          }),
          { timeoutMs: 180_000 },
        );
        await stage('prepare', STAGE_PROGRESS.prepare + (0.08 * (i + 1)) / plan.clips.length);
      }
      const hero = plan.clips[heroIndex];
      if (hero?.kind === 'video') {
        await run(
          'ffmpeg',
          endCardFrameArgs(
            media.video.path,
            (hero.startSec + hero.endSec) / 2,
            join(work, 'endcard.jpg'),
          ),
        );
        endCardBg = 'endcard.jpg';
      }
      await run('ffmpeg', proxyArgs(media.video.path, join(dir, 'proxy.mp4')), {
        timeoutMs: 300_000,
      });
    } else if (media.kind === 'photos') {
      const used = new Set(plan.clips.flatMap((c) => (c.kind === 'photo' ? [c.photoIndex] : [])));
      for (const idx of used) {
        await run(
          'ffmpeg',
          preparePhotoArgs(media.photos[idx]!.path, join(work, `photo_${idx}.jpg`), style.grade),
        );
      }
      const hero = plan.clips[heroIndex];
      if (hero?.kind === 'photo') endCardBg = `photo_${hero.photoIndex}.jpg`;
    }
    const track = plan.musicId === 'none' ? undefined : findTrack(plan.musicId);
    if (track)
      await copyFile(resolve(deps.musicDir, track.file), join(work, `music${extname(track.file)}`));
    let logoRel: string | null = null;
    const logoSrc = brandKit.logo?.src ?? null;
    if (logoSrc && !/^https?:\/\//.test(logoSrc)) {
      if (existsSync(logoSrc)) {
        logoRel = `logo${extname(logoSrc)}`;
        await copyFile(logoSrc, join(work, logoRel));
      } else warnings.push(`logo no encontrado: ${logoSrc}`);
    }

    // 5) Render Remotion
    await stage('render');
    const server = await serveDirectory(work);
    const renderPath = join(work, 'render.mp4');
    let durationSec: number;
    try {
      const props = planToProps(plan, brandKit, {
        videoClipSrc: (i) => server.url(`clip_${i}.mp4`),
        photoSrc: (i) => server.url(`photo_${i}.jpg`),
        musicSrc: track ? server.url(`music${extname(track.file)}`) : null,
        endCardBackgroundSrc: endCardBg ? server.url(endCardBg) : null,
        logoSrc: logoRel
          ? server.url(logoRel)
          : logoSrc && /^https?:\/\//.test(logoSrc)
            ? logoSrc
            : null,
      });
      durationSec = propsDurationInFrames(props) / FPS;
      let last = 0;
      await deps.renderer.render({
        props,
        output: renderPath,
        ...(signal ? { signal } : {}),
        onProgress: (p) => {
          if (p - last >= 0.05 || p === 1) {
            last = p;
            void stage(
              'render',
              STAGE_PROGRESS.render + p * (STAGE_PROGRESS.loudnorm - STAGE_PROGRESS.render),
            );
          }
        },
      });
    } finally {
      await server.close();
    }

    // 6) Loudnorm (o remux con faststart si no hay música)
    await stage('loudnorm');
    const output = join(dir, 'reel.mp4');
    if (track) await normalizeLoudness(renderPath, output, run);
    else {
      await run('ffmpeg', faststartArgs(renderPath, `${output}.tmp.mp4`));
      await rename(`${output}.tmp.mp4`, output);
    }

    // 7) Auditoría (informativa, nunca bloquea)
    await stage('audit');
    const audit = await auditReel(output, durationSec, Boolean(track), run);
    warnings.push(...audit.warnings);

    await repo.jobs.update(jobId, {
      status: 'done',
      stage: 'done',
      progress: 1,
      outputPath: output,
      warnings,
      audit: { ...audit, durationSec },
      finishedAt: new Date(),
    });
    await deps.report?.({ jobId, status: 'done', stage: 'done', progress: 1 });
    log(`[${jobId.slice(0, 8)}] done ${output}`);
  } catch (err) {
    const error = classifyError(err);
    await chain.catch(() => undefined);
    const current = await repo.jobs.get(jobId);
    await repo.jobs.update(jobId, { status: 'failed', error, warnings, finishedAt: new Date() });
    await deps.report?.({
      jobId,
      status: 'failed',
      stage: current?.stage ?? 'queued',
      progress: current?.progress ?? 0,
      message: `${error.code}: ${error.message}`,
    });
    log(`[${jobId.slice(0, 8)}] failed ${error.code}: ${error.message}`);
    throw err;
  }
}
