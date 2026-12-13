// Debe ir primero: carga .env antes de que los servicios lean sus variables (RENDER_ENGINE, etc.).
import { envFileStatus, onEnvReload } from './env';
import { MUSIC_CATALOG, NO_MUSIC_ID, availableTrackFile, isTrackAvailable, tracksForStyle, uncataloguedTracks } from './config/musicCatalog';
import { RunRecorder, probeMedia, runLogEnabled, runsDir } from './runlog';
import {
  authEnabled,
  checkKeyLimits,
  corsOptions,
  describeSecurity,
  maxQueuedJobs,
  processLimits,
  rateLimit,
  requireApiKey,
  trustProxySetting,
} from './security';
import { sanitizeNote, suspiciousPhrases } from './note';
import { auditReel, type AuditResult } from './audit';
import { normalizeLoudness, type LoudnessResult } from './loudness';
import { makePreviewProxy } from './proxy';
import { buildReview, frameAt, logoExtension, validateRenderRequest, type ReviewPayload } from './review';
import { RenderTimeoutError } from './remotion.service';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { probeVideo, extractFrames, renderReel, checkFfmpeg, ASSETS_DIR, type VideoInfo } from './video.service';
import { agencyFontFiles, effectiveConcurrency, renderReelWithRemotion, renderTimeoutMs, resolveEngine, type RenderEngine } from './remotion.service';
import { VISUAL_STYLES, getStyle, isVisualStyle, type VisualStyleId } from './styles';
import type { CoverageReport } from './clips';
import {
  analyzeProperty,
  applyBrandToPlan,
  checkApiKey,
  sanitizeApiKey,
  AppError,
  type PropertyData,
  type ReelPlan,
  type TokenUsage,
  type AnalysisTrace,
  hasValidPrice,
} from './openai.service';
import { buildDemoPlan } from './demo.service';
import { parsePropertyInfo } from './facts';
import { analyzePropertyWithGemini, resolveAiProvider, resolvePromptVersion, resolveThinkingLevel } from './gemini.service';
import { loadBrandConfig, type BrandConfig } from './brand';

const PORT = Number(process.env.PORT) || 3000;
// /tmp en Linux/Render; en Windows (desarrollo local) no existe, así que se usa el temporal del sistema.
const TMP_ROOT = process.platform === 'win32' ? os.tmpdir() : '/tmp';
const MAX_UPLOAD_BYTES = 250 * 1024 * 1024;
const JOB_TTL_MS = 30 * 60 * 1000;
// Activo por defecto; DEMO_MODE=false lo desactiva si en producción solo se quiere el flujo con IA.
const DEMO_ENABLED = process.env.DEMO_MODE?.trim() !== 'false';
const ALLOWED_EXT = new Set(['.mp4', '.mov', '.webm']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type JobStatus = 'queued' | 'processing' | 'review' | 'done' | 'error';

interface JobSummary {
  property: PropertyData;
  visual_highlights: string[];
  hook_title: string;
  end_card: { headline: string; details_line: string; cta: string };
  clips: Array<{
    start_sec: number;
    end_sec: number;
    caption: string;
    subtitle_detail: string;
    transition_in: string;
    text_layout: string;
    text_animation: string;
  }>;
  art: { visual_style: string; hook_variant: string; music_mood: string; engine: string; music: string | null; music_id: string | null; music_selected: string | null; music_reason: string | null; forced_style: string | null };
  coverage: CoverageReport[];
  engine_warning: string | null;
  duration: number;
  has_music: boolean;
  usage: TokenUsage;
  /** Carpeta del registro de la ejecución en runs/ (fase 0), o null si RUN_LOG=off. */
  run_id: string | null;
  /** Avisos de fiabilidad: cifras corregidas con la nota, nota sospechosa, render y auditoría del MP4. */
  warnings: string[];
  /** Auditoría del MP4 final (negro, congelados, sonoridad). */
  audit: AuditResult;
  /** Normalización de sonoridad aplicada al MP4 final (−14 LUFS, pico ≤ −1 dBTP). */
  loudness: LoudnessResult;
  /** auto: reglas editoriales automáticas (/api/process); manual: plan revisado en el editor (/api/render). */
  edit_mode: 'auto' | 'manual';
  ai: { provider: 'gemini' | 'openai' | 'demo'; model: string | null; thinking_level?: string | null };
  brand: { agencyName: string; primaryColor: string; showPrice: boolean; ctaText: string | null; logo: boolean; source: string };
}

interface Job {
  status: JobStatus;
  progress: number;
  step: string;
  videoUrl: string | null;
  summary: JobSummary | null;
  error: { code: string; message: string } | null;
  createdAt: number;
  dir: string;
  outputPath: string | null;
  /** Registro de la ejecución en runs/ (fase 0); también cuando el trabajo falla. */
  runId?: string | null;
  /** Estado del análisis para renderizar después (editor en dos pasos). Nunca contiene la key BYOK. */
  state?: PipelineState;
  /** Contenido de la pantalla de revisión (status "review"). */
  review?: ReviewPayload;
  /** Última actividad: los trabajos en revisión caducan por inactividad, no por antigüedad. */
  touchedAt?: number;
  /** Proxy ligero del bruto para el visor del editor (nunca se usa en el render). */
  proxy?: { status: 'pending' | 'ready' | 'failed'; path: string; ms?: number; bytes?: number | null };
}

/** Lo que el render necesita del análisis: sin AI ni key; permite renderizar una o varias veces. */
interface PipelineState {
  rec: RunRecorder;
  /** Avisos del análisis (nota sospechosa, cifras corregidas...): base de los avisos de cada render. */
  analysisWarnings: string[];
  info: VideoInfo;
  plan: ReelPlan;
  usage: TokenUsage;
  ai: JobSummary['ai'];
  brand: BrandConfig;
  forcedStyle: VisualStyleId | null;
  videoPath: string;
  renders: number;
}

// Intencionadamente NO hay campo apiKey: la key solo existe en el closure del pipeline (BYOK).
const jobs = new Map<string, Job>();

declare global {
  namespace Express {
    interface Request {
      jobId?: string;
    }
  }
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      const dir = path.join(TMP_ROOT, req.jobId!);
      fs.mkdir(dir, { recursive: true }).then(() => cb(null, dir), (err) => cb(err as Error, dir));
    },
    filename: (_req, file, cb) => cb(null, `input${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_EXT.has(path.extname(file.originalname).toLowerCase())) cb(null, true);
    else cb(new AppError('UNSUPPORTED_FORMAT', 'Formato no soportado. Sube un vídeo .mp4, .mov o .webm.'));
  },
});

// Un único pipeline a la vez: dos FFmpeg en paralelo no caben en 512 MB de RAM.
let pipelineQueue: Promise<void> = Promise.resolve();

/** Quita el contador " · 12 s" para registrar en consola solo los cambios de fase, no cada segundo. */
const stepKind = (step: string) => step.replace(/ · \d+ s$/, '').replace(/ \d+%$/, '');

function updateJob(jobId: string, patch: Partial<Job>): void {
  const job = jobs.get(jobId);
  if (!job) return;
  if (patch.step && stepKind(patch.step) !== stepKind(job.step)) {
    const time = new Date().toLocaleTimeString('es-ES', { hour12: false });
    console.log(`[job ${jobId.slice(0, 8)}] ${time} ${patch.progress ?? job.progress}% · ${stepKind(patch.step)}`);
  }
  Object.assign(job, patch);
}

/** apiKey === null significa modo demo: plan sin IA y sin extracción de fotogramas. */
/** Cómo se analiza el vídeo: demo (sin IA), OpenAI con la key BYOK del formulario o Gemini con la del servidor. */
type AnalysisMode = { kind: 'demo' } | { kind: 'openai'; apiKey: string } | { kind: 'gemini' };

async function runPipeline(
  jobId: string,
  analysis: AnalysisMode,
  propertyInfo: string,
  videoPath: string,
  brand: BrandConfig,
  forcedStyle: VisualStyleId | null,
  mode: 'auto' | 'review' = 'auto',
): Promise<void> {
  const job = jobs.get(jobId);
  if (!job) return;
  // Fase 0: registro de la ejecución en runs/ (solo observa; nunca cambia el resultado).
  const rec = new RunRecorder(jobId);
  job.runId = rec.dir ? rec.id : null;
  // Avisos de fiabilidad que verá el usuario (nota sospechosa, cifras corregidas, render, auditoría).
  const warnings: string[] = [];
  const suspicious = suspiciousPhrases(propertyInfo);
  if (suspicious.length) {
    warnings.push(`La nota contiene frases que parecen instrucciones para la IA (${suspicious.join(' · ')}); se han tratado como texto.`);
    console.warn(`[job ${jobId}] nota con posibles instrucciones: ${suspicious.join(' · ')}`);
  }
  rec.mark('probe');
  rec.set('input', {
    analysis: analysis.kind,
    forced_style: forcedStyle,
    note: propertyInfo,
    brand_show_price_requested: brand.showPrice,
  });
  // Contrato showPrice: si la nota no trae un precio válido, se fuerza a false antes de pedir el plan,
  // para que el prompt, el plan y la end card no prometan un precio que no existe.
  if (brand.showPrice && !hasValidPrice(parsePropertyInfo(propertyInfo).price)) {
    console.warn(`[job ${jobId}] showPrice=true pero la nota no trae un precio válido: se trata como false.`);
    brand = { ...brand, showPrice: false };
  }
  try {
    updateJob(jobId, { status: 'processing', progress: 8, step: 'Analizando vídeo' });
    const info = await probeVideo(videoPath);
    rec.set('source', { info, probe: await probeMedia(videoPath) });
    rec.mark('analysis');
    let trace: AnalysisTrace | null = null;

    let plan: ReelPlan;
    let usage: TokenUsage;
    let ai: JobSummary['ai'] = { provider: 'demo', model: null };
    if (analysis.kind === 'gemini') {
      // Vídeo nativo: sin extracción de fotogramas; Gemini ve el movimiento y escucha el audio.
      let model: string;
      ({ plan, usage, model, trace } = await analyzePropertyWithGemini(videoPath, propertyInfo, info.duration, {
        brand,
        forcedStyle,
        // Tramo 12–48 %: subida y procesado hasta 30 % (fase "vídeo"), análisis de 30 a 48 % (fase "IA").
        onStep: (step, fraction) => updateJob(jobId, { progress: Math.round(12 + fraction * 36), step }),
      }));
      ai = { provider: 'gemini', model, thinking_level: String(trace?.request?.thinking_level ?? 'default') };
    } else if (analysis.kind === 'openai') {
      updateJob(jobId, { progress: 12, step: 'Extrayendo fotogramas' });
      const frames = await extractFrames(videoPath, path.join(job.dir, 'frames'), info);

      updateJob(jobId, { progress: 30, step: 'Analizando con IA (gpt-5.4)' });
      ({ plan, usage, trace } = await analyzeProperty(analysis.apiKey, propertyInfo, frames, info.duration, brand, forcedStyle));
      await fs.rm(path.join(job.dir, 'frames'), { recursive: true, force: true });
      ai = { provider: 'openai', model: 'gpt-5.4' };
    } else {
      updateJob(jobId, { progress: 30, step: 'Generando plan demo (sin IA)' });
      plan = applyBrandToPlan(buildDemoPlan(propertyInfo, info.duration), brand);
      if (forcedStyle && plan.visual_style !== forcedStyle) {
        plan.visual_style = forcedStyle;
        // La pista del demo se eligió para su estilo: con estilo forzado, la primera del estilo elegido.
        plan.selected_music_id = tracksForStyle(forcedStyle)[0]?.id ?? '';
      }
      usage = { input_tokens: 0, output_tokens: 0, reasoning_tokens: 0, total_tokens: 0, strategy: 'demo' };
    }

    rec.addTimings('ai', trace?.timings_ms);
    if (trace?.request?.thinking_level_rejected) {
      warnings.push(`Gemini no admite GEMINI_THINKING_LEVEL=${String(trace.request.thinking_level_rejected)}: se ha usado su nivel por defecto.`);
    }
    if (trace?.request) rec.set('ai_request', trace.request);
    if (trace) await rec.writeText('plan.raw.json', trace.raw_text);
    await rec.writeJson('plan.json', plan);
    rec.set('edit_mode', mode === 'review' ? 'review' : 'auto');
    const state: PipelineState = { rec, analysisWarnings: [...warnings], info, plan, usage, ai, brand, forcedStyle, videoPath, renders: 0 };
    job.state = state;
    if (mode === 'review') {
      // Editor en dos pasos: el render espera a que una persona revise el plan (/api/render).
      updateJob(jobId, { progress: 50, step: 'Generando miniaturas' });
      const review = await buildReview(jobId, plan, videoPath, info, path.join(job.dir, 'thumbs'), brand, warnings, previewFonts(jobId));
      await rec.writeJson('plan.review.json', review.plan);
      rec.mark('review');
      await rec.finish('review', { warnings });
      updateJob(jobId, { status: 'review', progress: 50, step: 'Listo para revisar', review, touchedAt: Date.now() });
      // El proxy del visor se genera en segundo plano: el editor se abre ya con el archivo local o el bruto.
      void buildPreviewProxy(jobId, rec);
      return;
    }
    await renderStage(jobId, state, false);
  } catch (err) {
    await failJob(jobId, rec, warnings, err);
  }
}

async function buildPreviewProxy(jobId: string, rec: RunRecorder): Promise<void> {
  const job = jobs.get(jobId);
  if (!job?.state) return;
  job.proxy = { status: 'pending', path: path.join(job.dir, 'preview-proxy.mp4') };
  const result = await makePreviewProxy(job.state.videoPath, job.proxy.path);
  if (!jobs.has(jobId)) return;
  job.proxy = { ...job.proxy, status: result.ok ? 'ready' : 'failed', ms: result.ms, bytes: result.bytes };
  rec.set('preview_proxy', { ok: result.ok, ms: result.ms, bytes: result.bytes, reason: result.reason ?? null });
  const mb = result.bytes ? ` · ${(result.bytes / 1024 / 1024).toFixed(1)} MB` : '';
  console.log(`[job ${jobId.slice(0, 8)}] proxy del visor ${result.ok ? 'listo' : `falló (${result.reason})`} en ${(result.ms / 1000).toFixed(1)} s${mb}`);
}

async function failJob(jobId: string, rec: RunRecorder, warnings: string[], err: unknown): Promise<void> {
  const error =
    err instanceof AppError
      ? { code: err.code, message: err.message }
      : { code: 'PROCESSING_ERROR', message: 'No se pudo procesar el vídeo. Comprueba que el archivo no esté dañado.' };
  // Solo registramos el código y el detalle técnico de FFmpeg, nunca el objeto de error de OpenAI (BYOK).
  console.error(`[job ${jobId}] error ${error.code}`, err instanceof AppError ? '' : (err as Error).message);
  updateJob(jobId, { status: 'error', step: 'Error', error });
  await rec.finish('error', { error, warnings });
}

/**
 * Render, normalización de audio, auditoría y registro. La usan /api/process (plan automático, manual =
 * false) y /api/render (plan editado por una persona, manual = true).
 */
async function renderStage(
  jobId: string,
  state: PipelineState,
  manual: boolean,
  beforeRender?: (rec: RunRecorder) => Promise<void>,
): Promise<void> {
  const job = jobs.get(jobId);
  if (!job) return;
  // Cada render repetido desde el editor deja su propio registro en runs/.
  const rec = state.renders > 0 ? await state.rec.fork(jobId) : state.rec;
  state.renders++;
  if (beforeRender) await beforeRender(rec);
  job.runId = rec.dir ? rec.id : null;
  const warnings = [...state.analysisWarnings];
  const { info, plan, usage, ai, brand, forcedStyle, videoPath } = state;
  rec.set('edit_mode', manual ? 'manual' : 'auto');
  try {
    rec.mark('render');

    const { engine: wanted, warning } = resolveEngine();
    if (warning) console.warn(`[job ${jobId}] ${warning}`);
    let engineWarning = warning;
    let engine: RenderEngine = wanted;

    const renderWithFfmpeg = () => {
      updateJob(jobId, { progress: 50, step: 'Renderizando clips (FFmpeg)' });
      return renderReel(videoPath, plan, job.dir, {
        info,
        brand,
        manual,
        onProgress: (done, total) => {
          updateJob(jobId, {
            progress: 50 + Math.round((done / total) * 42),
            step: done < total ? `Renderizando clip ${done + 1} de ${total - 1}` : 'Montaje final y música',
          });
        },
      });
    };

    let result: Awaited<ReturnType<typeof renderReel>> | Awaited<ReturnType<typeof renderReelWithRemotion>>;
    if (engine === 'remotion') {
      try {
        updateJob(jobId, { progress: 50, step: 'Preparando clips (FFmpeg)' });
        result = await renderReelWithRemotion(videoPath, plan, jobId, job.dir, {
          brand,
          port: PORT,
          info,
          manual,
          onProgress: (fraction, step) => updateJob(jobId, { progress: 50 + Math.round(fraction * 45), step }),
        });
      } catch (err) {
        // Remotion depende de Chrome y de memoria: si falla, el usuario recibe igualmente su reel con FFmpeg,
        // pero con otro acabado (720x1280, plantillas FFmpeg): se avisa siempre.
        engineWarning =
          err instanceof RenderTimeoutError
            ? `${err.message}; se ha entregado con FFmpeg (720x1280, otro acabado).`
            : `Remotion falló (${(err as Error).message.slice(0, 160)}); se ha entregado con FFmpeg (720x1280, otro acabado).`;
        console.warn(`[job ${jobId}] ${engineWarning}`);
        engine = 'ffmpeg';
        result = await renderWithFfmpeg();
      }
    } else {
      result = await renderWithFfmpeg();
    }

    rec.mark('record');
    if ('timings_ms' in result) rec.addTimings('render', result.timings_ms);
    const { outputPath: _out, ...renderData } = result;
    await rec.writeJson('render.json', { engine, engine_warning: engineWarning, ...renderData });

    // Sonoridad estándar de Reels/TikTok (−14 LUFS, pico ≤ −1 dBTP): solo se reprocesa el audio.
    updateJob(jobId, { progress: 96, step: 'Normalizando el audio' });
    const loudness = await normalizeLoudness(result.outputPath);
    rec.addTimings('loudness', { total: loudness.duration_ms });
    rec.set('loudness', loudness);
    if (!loudness.applied && loudness.reason?.startsWith('fallo')) {
      warnings.push(`No se pudo normalizar el audio (${loudness.reason}); se entrega con el volumen original.`);
    }

    // Auditoría del MP4 final (negro, congelados, sonoridad): solo avisa, nunca bloquea la entrega.
    updateJob(jobId, { progress: 97, step: 'Revisando el vídeo final' });
    const audit: AuditResult = await auditReel(result.outputPath, {
      duration: result.duration,
      endCardSec: 3,
      hasAudio: result.hasMusic,
      // "Sin música" elegido en el editor no es un problema que avisar.
      silentByChoice: plan.selected_music_id === NO_MUSIC_ID,
    });
    rec.addTimings('audit', { total: audit.duration_ms });
    rec.set('audit', audit);
    if (plan.warnings?.length) warnings.push(...plan.warnings);
    if (engineWarning) warnings.push(engineWarning);
    warnings.push(...audit.warnings);

    updateJob(jobId, {
      status: 'done',
      progress: 100,
      step: 'Completado',
      outputPath: result.outputPath,
      videoUrl: `/api/video/${jobId}`,
      summary: {
        property: plan.property,
        visual_highlights: plan.visual_highlights,
        hook_title: plan.hook_title,
        end_card: plan.end_card,
        clips: result.clips,
        art: {
          ...result.art,
          engine,
          music: result.music,
          music_id: result.musicId,
          music_selected: plan.selected_music_id || null,
          music_reason: plan.music_reason || null,
          forced_style: forcedStyle,
        },
        coverage: result.coverage,
        ai,
        engine_warning: engineWarning,
        duration: result.duration,
        has_music: result.hasMusic,
        usage,
        warnings,
        audit,
        loudness,
        edit_mode: manual ? 'manual' : 'auto',
        run_id: rec.dir ? rec.id : null,
        brand: {
          agencyName: brand.agencyName,
          primaryColor: brand.primaryColor,
          showPrice: brand.showPrice,
          ctaText: brand.ctaText,
          logo: result.logoUsed,
          source: brand.source,
        },
      },
    });
    console.log(`[job ${jobId}] completado con ${engine} (${result.duration}s, ${usage.total_tokens} tokens)`);
    // Después de entregar el reel: métricas del MP4, capturas y run.json (no retrasa la descarga).
    await rec.recordOutput(result.outputPath, result.duration);
    await rec.finish('done', {
      ai,
      engine,
      engine_warning: engineWarning,
      warnings,
      usage,
      plan_stats: { clips_planned: plan.clips.length, clips_rendered: result.clips.length, duration: result.duration },
    });
    if (rec.dir) console.log(`[job ${jobId}] registro: ${rec.dir}`);
  } catch (err) {
    await failJob(jobId, rec, warnings, err);
  }
}

const app = express();
// Seguridad (fase 2): IP real tras el proxy de Render, CORS restringido (por defecto solo el mismo origen).
app.set('trust proxy', trustProxySetting());
app.use(cors(corsOptions().options));
app.use(express.static(path.resolve(__dirname, '..', 'public')));

app.get('/healthz', (_req, res) => {
  res.json({ ok: true });
});

// Assets para el Chrome de Remotion y para Studio: solo desde la propia máquina, nunca desde fuera.
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const STATIC_ASSET_EXT = new Set(['.mp3', '.ttf', '.otf', '.woff', '.woff2', '.png', '.jpg', '.jpeg', '.webp']);
const renderAssets = express.Router();
renderAssets.use((req, res, next) => {
  if (LOOPBACK.has(req.socket.remoteAddress ?? '')) return next();
  res.status(403).end();
});
renderAssets.get('/job/:jobId/:file', (req, res) => {
  const { jobId, file } = req.params;
  const full = path.join(TMP_ROOT, jobId, file);
  if (!UUID_RE.test(jobId) || !/^(rclip_\d+\.mp4|endcard_bg\.jpg|logo\.(png|jpg|webp))$/.test(file) || !existsSync(full)) {
    res.status(404).end();
    return;
  }
  res.sendFile(full);
});
renderAssets.get('/static/*rel', (req, res) => {
  const segments = (req.params as unknown as { rel: string[] }).rel;
  const full = path.resolve(ASSETS_DIR, ...segments);
  const inside = full.startsWith(ASSETS_DIR + path.sep);
  if (!inside || !STATIC_ASSET_EXT.has(path.extname(full).toLowerCase()) || !existsSync(full)) {
    res.status(404).end();
    return;
  }
  res.sendFile(full);
});
renderAssets.get('/brand/logo', (_req, res) => {
  const { logoPath } = loadBrandConfig();
  if (!logoPath) {
    res.status(404).end();
    return;
  }
  res.sendFile(logoPath);
});
app.use('/render-assets', renderAssets);

app.get('/api/config', (_req, res) => {
  const ai = resolveAiProvider();
  res.set('Cache-Control', 'no-store');
  res.json({ demoEnabled: DEMO_ENABLED, engine: resolveEngine().engine, aiProvider: ai.provider, aiModel: ai.model, authRequired: authEnabled() });
});

app.post('/api/check-key', rateLimit('check-key', checkKeyLimits), requireApiKey, express.json({ limit: '2kb' }), async (req: Request, res: Response) => {
  const apiKey = sanitizeApiKey(req.body?.apiKey);
  if (!apiKey) {
    res.status(400).json({
      error: { code: 'INVALID_API_KEY', message: 'La API key de OpenAI no tiene un formato válido (debe empezar por "sk-").' },
    });
    return;
  }
  try {
    await checkApiKey(apiKey);
    res.json({ ok: true });
  } catch (err) {
    const e = err instanceof AppError ? err : new AppError('AI_ERROR', 'No se pudo validar la API key.');
    res.status(e.code === 'INVALID_API_KEY' ? 401 : 400).json({ error: { code: e.code, message: e.message } });
  }
});

/** Cadena de la subida: límite por IP, clave de acceso y tope de la cola, antes de aceptar hasta 250 MB. */
const uploadGuards = [
  rateLimit('process', processLimits),
  requireApiKey,
  (_req: Request, res: Response, next: NextFunction) => {
    const active = [...jobs.values()].filter((j) => j.status === 'queued' || j.status === 'processing').length;
    if (active >= maxQueuedJobs()) {
      res.status(503).json({ error: { code: 'QUEUE_FULL', message: `Hay ${active} vídeos en proceso o en cola. Inténtalo en unos minutos.` } });
      return;
    }
    next();
  },
  (req: Request, _res: Response, next: NextFunction) => {
    req.jobId = randomUUID();
    next();
  },
  upload.single('video'),
];

/**
 * /api/process (un paso: análisis + render) y /api/analyze (editor en dos pasos: el trabajo se queda en
 * "review" con el plan saneado, miniaturas, estilos y músicas; luego /api/render).
 */
function acceptUpload(mode: 'auto' | 'review') {
  return async (req: Request, res: Response) => {
    const jobId = req.jobId!;
    const dir = path.join(TMP_ROOT, jobId);
    const fail = async (status: number, code: string, message: string) => {
      await fs.rm(dir, { recursive: true, force: true });
      res.status(status).json({ error: { code, message } });
    };

    const demo = DEMO_ENABLED && String(req.body?.demo ?? '') === 'true';
    const { provider, warning: providerWarning } = resolveAiProvider();
    if (providerWarning) console.warn(`[ai] ${providerWarning}`);
    // Con Gemini la clave es la del servidor: la key de OpenAI del formulario no se pide ni se usa.
    const useGemini = !demo && provider === 'gemini';
    const apiKey = demo || useGemini ? null : sanitizeApiKey(req.body?.apiKey);
    // La nota es un dato no confiable: se limpian caracteres invisibles y delimitadores antes de usarla.
    const propertyInfo = sanitizeNote(String(req.body?.propertyInfo ?? ''));
    const styleField = String(req.body?.visualStyle ?? 'auto');
    const forcedStyle: VisualStyleId | null = isVisualStyle(styleField) ? styleField : null;

    if (!req.file) return fail(400, 'NO_VIDEO', 'Adjunta un vídeo del inmueble.');
    if (!demo && !useGemini && !apiKey)
      return fail(400, 'INVALID_API_KEY', 'La API key de OpenAI no tiene un formato válido (debe empezar por "sk-").');
    if (propertyInfo.length < 10)
      return fail(400, 'INVALID_PROPERTY_INFO', 'Describe el inmueble con al menos 10 caracteres.');
    if (propertyInfo.length > 3000)
      return fail(400, 'INVALID_PROPERTY_INFO', 'La descripción del inmueble no puede superar 3000 caracteres.');

    jobs.set(jobId, {
      status: 'queued',
      progress: 5,
      step: 'En cola',
      videoUrl: null,
      summary: null,
      error: null,
      createdAt: Date.now(),
      dir,
      outputPath: null,
    });
    res.status(202).json({ jobId });

    // brand.json se lee en cada petición: editarlo entre ejecuciones cambia la marca sin reiniciar.
    const brand = loadBrandConfig();
    for (const warning of brand.warnings) console.warn(`[brand] ${warning}`);
    const analysis: AnalysisMode = demo ? { kind: 'demo' } : useGemini ? { kind: 'gemini' } : { kind: 'openai', apiKey: apiKey! };
    pipelineQueue = pipelineQueue.then(() => runPipeline(jobId, analysis, propertyInfo, req.file!.path, brand, forcedStyle, mode));
  };
}

app.post('/api/process', ...uploadGuards, acceptUpload('auto'));
app.post('/api/analyze', ...uploadGuards, acceptUpload('review'));

/** Trabajo del editor: existe, tiene análisis y no se está renderizando. */
function reviewJob(jobId: string): Job | null {
  const job = UUID_RE.test(jobId) ? jobs.get(jobId) : undefined;
  if (!job || !job.review || !job.state) return null;
  job.touchedAt = Date.now();
  return job;
}

const LOGO_MAX_BYTES = 2 * 1024 * 1024;
const renderUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: LOGO_MAX_BYTES, files: 1, fields: 4, fieldSize: 256 * 1024 } });

app.post(
  '/api/render',
  rateLimit('render', processLimits),
  requireApiKey,
  (req: Request, res: Response, next: NextFunction) => {
    renderUpload.single('logo')(req, res, (err: unknown) => {
      if (!err) return next();
      const message =
        err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE' ? 'El logo no puede superar 2 MB.' : 'Petición de render no válida.';
      res.status(400).json({ error: { code: 'INVALID_RENDER_REQUEST', message } });
    });
  },
  async (req: Request, res: Response) => {
    let body: unknown;
    try {
      body = JSON.parse(String(req.body?.payload ?? ''));
    } catch {
      res.status(400).json({ error: { code: 'INVALID_RENDER_REQUEST', message: 'El plan editado no es JSON válido.' } });
      return;
    }
    const jobId = String((body as { jobId?: unknown })?.jobId ?? '');
    const job = reviewJob(jobId);
    if (!job) {
      res.status(404).json({ error: { code: 'JOB_NOT_FOUND', message: 'El análisis no existe o ha caducado: vuelve a subir el vídeo.' } });
      return;
    }
    if (job.status === 'queued' || job.status === 'processing') {
      res.status(409).json({ error: { code: 'JOB_BUSY', message: 'Este vídeo ya se está renderizando.' } });
      return;
    }
    const active = [...jobs.values()].filter((j) => j.status === 'queued' || j.status === 'processing').length;
    if (active >= maxQueuedJobs()) {
      res.status(503).json({ error: { code: 'QUEUE_FULL', message: `Hay ${active} vídeos en proceso o en cola. Inténtalo en unos minutos.` } });
      return;
    }
    const state = job.state!;

    // Logo subido: se reconoce por su firma (PNG/JPEG/WebP), se guarda en la carpeta del trabajo.
    let uploadedLogo: string | null = null;
    if (req.file) {
      const ext = logoExtension(req.file.buffer);
      if (!ext) {
        res.status(400).json({ error: { code: 'INVALID_LOGO', message: 'El logo debe ser una imagen PNG, JPG o WebP.' } });
        return;
      }
      for (const old of ['.png', '.jpg', '.webp']) await fs.rm(path.join(job.dir, `logo${old}`), { force: true });
      uploadedLogo = path.join(job.dir, `logo${ext}`);
      await fs.writeFile(uploadedLogo, req.file.buffer);
    } else {
      const previous = ['.png', '.jpg', '.webp'].map((e) => path.join(job.dir, `logo${e}`)).find((f) => existsSync(f));
      uploadedLogo = previous ?? null;
    }

    const request = validateRenderRequest(body, state.plan, state.info.duration, state.brand, uploadedLogo);
    if (request.errors.length) {
      res.status(400).json({ error: { code: 'INVALID_PLAN', message: request.errors[0], details: request.errors.slice(0, 10) } });
      return;
    }

    updateJob(jobId, { status: 'queued', progress: 50, step: 'En cola para renderizar', videoUrl: null, summary: null, error: null, outputPath: null });
    res.status(202).json({ jobId });

    const renderState: PipelineState = { ...state, plan: request.plan, brand: request.brand };
    pipelineQueue = pipelineQueue.then(async () => {
      const rec = state.renders > 0 ? null : state.rec;
      // El registro del primer render es el del análisis; los siguientes se bifurcan en renderStage.
      if (rec) {
        await rec.writeJson('plan.edited.json', request.plan);
        rec.set('editor', request.options);
      }
      updateJob(jobId, { status: 'processing' });
      await renderStage(jobId, renderState, true, async (r) => {
        if (!rec) {
          await r.writeJson('plan.edited.json', request.plan);
          r.set('editor', request.options);
        }
      });
      state.renders = renderState.renders;
    });
  },
);

/** Miniatura de un instante del bruto (editor): ?t= en segundos, cuantizado a 0,1 s y en caché. */
app.get('/api/frame/:jobId', async (req, res) => {
  const job = reviewJob(req.params.jobId);
  const t = Number(req.query.t);
  if (!job || !Number.isFinite(t)) {
    res.status(404).end();
    return;
  }
  try {
    const file = await frameAt(job.state!.videoPath, path.join(job.dir, 'thumbs'), t, job.state!.info.duration);
    res.set('Cache-Control', 'private, max-age=3600');
    res.sendFile(file);
  } catch {
    res.status(404).end();
  }
});

/** Fuentes propias de la agencia por familia visual, servidas al visor del editor. */
function previewFonts(jobId: string): Record<string, { titleUrl: string | null; bodyUrl: string | null }> {
  const url = (file: string | null) =>
    file ? `/api/jobs/${jobId}/font/${path.relative(ASSETS_DIR, file).split(path.sep).map(encodeURIComponent).join('/')}` : null;
  return Object.fromEntries(
    VISUAL_STYLES.map((id) => {
      const files = agencyFontFiles(getStyle(id));
      return [id, { titleUrl: url(files.title), bodyUrl: url(files.body) }];
    }),
  );
}

/**
 * Vídeo bruto para el visor (@remotion/player) cuando el navegador no tiene el archivo local (otra
 * pestaña, modo demo recargado...). sendFile atiende Range con 206 Partial Content: el visor puede
 * saltar a cualquier punto sin descargar el vídeo entero.
 */
app.get('/api/jobs/:jobId/source', (req, res) => {
  const job = reviewJob(req.params.jobId);
  // ?proxy=1: versión ligera (540p, keyframe cada 0,5 s) para el visor; el render usa siempre el bruto.
  const wantsProxy = req.query.proxy !== undefined;
  const file = wantsProxy ? (job?.proxy?.status === 'ready' ? job.proxy.path : undefined) : job?.state?.videoPath;
  if (!file || !existsSync(file)) {
    res.status(404).end();
    return;
  }
  res.set('Cache-Control', 'private, max-age=3600');
  res.sendFile(file, { acceptRanges: true });
});

/** Estado del proxy del visor: el editor cambia a él en cuanto está listo. */
app.get('/api/jobs/:jobId/proxy', (req, res) => {
  const job = reviewJob(req.params.jobId);
  if (!job) {
    res.status(404).json({ error: { code: 'JOB_NOT_FOUND', message: 'Trabajo no encontrado o caducado.' } });
    return;
  }
  const status = job.proxy?.status ?? 'pending';
  res.set('Cache-Control', 'no-store');
  res.json({ status, url: status === 'ready' ? `/api/jobs/${req.params.jobId}/source?proxy=1` : null, ms: job.proxy?.ms ?? null });
});

/** Fuentes de assets/fonts para el visor (solo archivos de fuente, nunca fuera de assets/fonts). */
app.get('/api/jobs/:jobId/font/*rel', (req, res) => {
  const segments = (req.params as unknown as { rel: string[] }).rel;
  const full = path.resolve(ASSETS_DIR, ...segments);
  const inside = full.startsWith(path.join(ASSETS_DIR, 'fonts') + path.sep);
  if (!reviewJob(req.params.jobId) || !inside || !/\.(ttf|otf|woff2?)$/i.test(full) || !existsSync(full)) {
    res.status(404).end();
    return;
  }
  res.set('Cache-Control', 'private, max-age=86400');
  res.sendFile(full);
});

/** Preescucha de las pistas disponibles (solo para trabajos del editor). */
app.get('/api/music/:jobId/:trackId', (req, res) => {
  const file = reviewJob(req.params.jobId) ? availableTrackFile(req.params.trackId) : null;
  if (!file) {
    res.status(404).end();
    return;
  }
  res.sendFile(file);
});

/** Logo de brand.json, para la vista previa de la tarjeta final en el editor. */
app.get('/api/brand-logo/:jobId', (req, res) => {
  const job = reviewJob(req.params.jobId);
  const logo = job?.state?.brand.logoPath;
  if (!logo || !existsSync(logo)) {
    res.status(404).end();
    return;
  }
  res.sendFile(logo);
});

app.get('/api/status/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) {
    res.status(404).json({ error: { code: 'JOB_NOT_FOUND', message: 'Trabajo no encontrado o caducado.' } });
    return;
  }
  const { status, progress, step, videoUrl, summary, error, runId } = job;
  // En "review" se devuelve además todo lo que necesita la pantalla de edición.
  const review = status === 'review' ? job.review : undefined;
  res.json({ status, progress, step, videoUrl, summary, error, run_id: runId ?? null, ...(review ? { review } : {}) });
});

app.get('/api/video/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job || job.status !== 'done' || !job.outputPath || !existsSync(job.outputPath)) {
    res.status(404).json({ error: { code: 'VIDEO_NOT_FOUND', message: 'Vídeo no disponible.' } });
    return;
  }
  if (req.query.download !== undefined) res.download(job.outputPath, `reel-${req.params.jobId.slice(0, 8)}.mp4`);
  else res.sendFile(job.outputPath);
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (_req.jobId) void fs.rm(path.join(TMP_ROOT, _req.jobId), { recursive: true, force: true });
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ error: { code: 'FILE_TOO_LARGE', message: 'El vídeo supera el límite de 250 MB.' } });
    return;
  }
  if (err instanceof AppError) {
    res.status(400).json({ error: { code: err.code, message: err.message } });
    return;
  }
  console.error('Error no controlado:', (err as Error)?.message);
  res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Error interno del servidor.' } });
});

async function cleanupOldJobs(): Promise<void> {
  const now = Date.now();
  // Los trabajos del editor caducan por inactividad (touchedAt), no por antigüedad: revisar lleva su tiempo.
  const lastUse = (job: Job) => Math.max(job.createdAt, job.touchedAt ?? 0);
  for (const [id, job] of jobs) {
    if (now - lastUse(job) > JOB_TTL_MS && job.status !== 'processing' && job.status !== 'queued') jobs.delete(id);
  }
  const entries = await fs.readdir(TMP_ROOT, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    // Solo carpetas con nombre UUID: /tmp es compartido y no debemos tocar nada ajeno.
    if (!entry.isDirectory() || !UUID_RE.test(entry.name)) continue;
    const job = jobs.get(entry.name);
    if (job && (job.status === 'processing' || job.status === 'queued' || now - lastUse(job) <= JOB_TTL_MS)) continue;
    const dir = path.join(TMP_ROOT, entry.name);
    const stat = await fs.stat(dir).catch(() => null);
    if (stat && now - stat.mtimeMs > JOB_TTL_MS) await fs.rm(dir, { recursive: true, force: true });
  }
}

setInterval(() => void cleanupOldJobs(), 5 * 60 * 1000).unref();

/** Resumen de configuración (sin valores secretos) para ver de un vistazo qué se está usando. */
function logConfig(when: string): void {
  const ai = resolveAiProvider();
  const engine = resolveEngine();
  console.log(
    `[config] ${when} · .env: ${envFileStatus.loaded ? 'cargado' : 'no encontrado'} · IA: ${ai.provider} (${ai.model}) · ` +
      `GEMINI_API_KEY: ${process.env.GEMINI_API_KEY?.trim() ? 'definida' : 'no definida'} · ` +
      `motor: ${engine.engine}${engine.engine === 'remotion' ? ` (concurrencia ${effectiveConcurrency()})` : ''} · Node ${process.version}`,
  );
  if (ai.warning) console.warn(`[config] ${ai.warning}`);
  if (engine.warning) console.warn(`[config] ${engine.warning}`);
  const tracks = MUSIC_CATALOG.filter((t) => t.id !== 'default_fallback');
  const ready = tracks.filter(isTrackAvailable).length;
  console.log(`[config] Música: ${ready}/${tracks.length} pistas del catálogo en assets/music/${ready < tracks.length ? ' (las que faltan caen a otra del estilo o a assets/music.mp3)' : ''}`);
  const stray = uncataloguedTracks();
  if (stray.length) console.warn(`[config] Pistas en assets/music/ sin registrar en src/config/musicCatalog.ts: ${stray.join(', ')}`);
  console.log(`[config] Registro de ejecuciones: ${runLogEnabled() ? runsDir() : 'desactivado (RUN_LOG=off)'}`);
  const thinking = resolveThinkingLevel();
  console.log(`[config] Razonamiento de Gemini: ${thinking.name ?? 'por defecto del modelo (GEMINI_THINKING_LEVEL vacío)'}`);
  if (thinking.warning) console.warn(`[config] ${thinking.warning}`);
  const promptVersion = resolvePromptVersion();
  console.log(`[config] Prompt de Gemini: ${promptVersion.version}${promptVersion.version === 'v1' ? ' (por defecto; GEMINI_PROMPT_VERSION=v2 para el nuevo)' : ''}`);
  if (promptVersion.warning) console.warn(`[config] ${promptVersion.warning}`);
  console.log(`[config] Seguridad: ${describeSecurity()}`);
  if (!authEnabled() && (process.env.RENDER || process.env.NODE_ENV === 'production')) {
    console.warn('[config] ⚠ Servidor público sin APP_API_KEY: cualquiera puede gastar tu cuota de Gemini. Define APP_API_KEY.');
  }
  console.log(`[config] Tiempo máximo del render con Remotion: ${Math.round(renderTimeoutMs() / 1000)} s (RENDER_TIMEOUT_MS)`);
}

onEnvReload(() => logConfig('.env modificado, aplicado a los siguientes trabajos'));

const server = app.listen(PORT, () => {
  console.log(`Servidor escuchando en http://localhost:${PORT}`);
  logConfig('arranque');
  void cleanupOldJobs();
  void checkFfmpeg().then((ok) => {
    if (!ok) console.error('⚠ No se encontró ffmpeg/ffprobe en el PATH: el procesamiento de vídeo fallará hasta instalarlo.');
  });
});

// En Windows, cortar con Ctrl+C a veces deja vivo el servidor anterior: el nuevo no puede abrir el puerto
// y el navegador sigue hablando con el viejo (con su código y su configuración antiguos).
server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(
      `\n[config] El puerto ${PORT} ya está en uso: probablemente sigue abierto un servidor anterior.\n` +
        `  Windows:  netstat -ano | findstr :${PORT}   y después   taskkill /PID <pid> /F\n` +
        `  Linux/macOS:  lsof -i :${PORT}   y después   kill <pid>\n`,
    );
    process.exit(1);
  }
  throw err;
});
