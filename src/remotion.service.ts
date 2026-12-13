import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import type { BrandConfig } from './brand';
import { type CoverageReport } from './clips';
import { resolveMusicFile } from './config/musicCatalog';
import { editPlan } from './edit';
import { clipFrames, clipTexts, endCardBackgroundClip, templateFor, transitionFor } from './reel-props';
import { getStyle, type SanitizedClip } from './styles';
import {
  ASSETS_DIR,
  baseVideoFilter,
  encodeArgs,
  ffmpeg,
  probeVideo,
  resolveFonts,
  type RenderPlan,
  type VideoInfo,
} from './video.service';
import { computeDurationInFrames, FPS, HEIGHT, WIDTH } from '../remotion/timeline';
import type { ReelClip, ReelProps, TemplateId } from '../remotion/types';

const PROJECT_ROOT = path.resolve(__dirname, '..');
const ENTRY_POINT = path.join(PROJECT_ROOT, 'remotion', 'index.ts');
export const LAST_PROPS_FILE = path.join(PROJECT_ROOT, 'remotion', 'last-props.json');
const COMPOSITION_ID = 'RealEstateReel';
const PREPROCESS_GRADE = 'eq=contrast=1.05:brightness=0.02:saturation=1.08,unsharp=5:5:0.4:5:5:0.0';
/**
 * Relleno con el último fotograma (hasta 2 s) para planos que llegan al final del bruto: la duración de
 * ffprobe incluye el audio, que a menudo dura algo más que el vídeo, y el plano se quedaba corto.
 */
export const END_PAD = 'tpad=stop_mode=clone:stop_duration=2';

export type RenderEngine = 'remotion' | 'ffmpeg';

/** Límite de memoria real del contenedor (cgroup v2/v1); os.totalmem() devuelve la del host en Docker. */
export function availableMemoryBytes(): number {
  for (const file of ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes']) {
    try {
      const value = Number(readFileSync(file, 'utf8').trim());
      if (Number.isFinite(value) && value > 0 && value < os.totalmem()) return value;
    } catch {
      // no es Linux con cgroups: se usa la memoria total
    }
  }
  return os.totalmem();
}

// Medido: el render de Remotion (Chrome + compositor + x264) pica en ~1.4 GB; con Node, ~1.6 GB.
const MIN_REMOTION_MEMORY = 2 * 1024 ** 3;

/**
 * RENDER_ENGINE=remotion|ffmpeg (por defecto ffmpeg, que cabe en Render free). Remotion necesita
 * Chrome y ~2 GB: si el entorno tiene menos memoria se usa FFmpeg aunque se haya pedido Remotion.
 */
export function resolveEngine(): { engine: RenderEngine; warning: string | null } {
  const wanted = process.env.RENDER_ENGINE?.trim().toLowerCase() === 'remotion' ? 'remotion' : 'ffmpeg';
  if (wanted === 'remotion' && availableMemoryBytes() < MIN_REMOTION_MEMORY) {
    const gb = (availableMemoryBytes() / 1024 ** 3).toFixed(1);
    return { engine: 'ffmpeg', warning: `RENDER_ENGINE=remotion ignorado: solo hay ${gb} GB de RAM (mínimo 2 GB). Se usa FFmpeg.` };
  }
  return { engine: wanted, warning: null };
}

/** bold_showcase no tiene plantilla Remotion propia: comparte el lenguaje ágil de urban_dynamic. */
export { templateFor };

/**
 * Fuentes propias de la agencia (assets/fonts/...) para una familia visual; null = la pareja tipográfica
 * de la plantilla (font.ttf genérica o fuente del sistema no cuentan como propias).
 */
export function agencyFontFiles(style: ReturnType<typeof getStyle>): { title: string | null; body: string | null } {
  let fonts: { title: string; body: string };
  try {
    fonts = resolveFonts(style);
  } catch {
    return { title: null, body: null };
  }
  const own = (file: string) => (path.basename(file) === 'font.ttf' || !file.startsWith(ASSETS_DIR + path.sep) ? null : file);
  return { title: own(fonts.title), body: own(fonts.body) };
}

/**
 * Rutas que el servidor expone en /render-assets solo a peticiones locales (Chrome de Remotion y Studio).
 * Se usa HTTP en vez de file:// para que las rutas funcionen igual en Windows y Linux.
 */
export interface AssetUrls {
  base: string;
  jobFile: (jobId: string, file: string) => string;
  staticFile: (absolutePath: string) => string | null;
  logo: string;
}

export function assetUrls(port: number): AssetUrls {
  const base = `http://127.0.0.1:${port}/render-assets`;
  return {
    base,
    jobFile: (jobId, file) => `${base}/job/${jobId}/${encodeURIComponent(file)}`,
    staticFile: (absolutePath) => {
      const rel = path.relative(ASSETS_DIR, absolutePath);
      if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
      return `${base}/static/${rel.split(path.sep).map(encodeURIComponent).join('/')}`;
    },
    logo: `${base}/brand/logo`,
  };
}

export const END_CARD_BG = 'endcard_bg.jpg';

/**
 * Fondo de la end card: fotograma central del primer clip hero tras el hook (o del hook). Se extrae a
 * 540 px de ancho: va desenfocado 18 px, así que la resolución completa solo añadiría peso.
 */
async function extractEndCardFrame(files: string[], clips: SanitizedClip[], jobDir: string): Promise<string | null> {
  if (!files.length) return null;
  const index = endCardBackgroundClip(clips);
  const source = files[index];
  const clip = clips[index];
  const mid = Math.max(0, (clip.end_sec - clip.start_sec) / 2);
  const out = path.join(jobDir, END_CARD_BG);
  try {
    await ffmpeg(['-ss', mid.toFixed(2), '-i', source, '-frames:v', '1', '-vf', 'scale=540:-2', '-q:v', '4', out]);
    return out;
  } catch (err) {
    console.warn('[remotion] No se pudo extraer el fondo de la end card; se usa un degradado.', err);
    return null;
  }
}

/** Fase FFmpeg: cada clip validado a 1080x1920, 30 fps, etalonaje ligero y sin audio original. */
async function preprocessClip(videoPath: string, info: VideoInfo, clip: SanitizedClip, index: number, jobDir: string): Promise<string> {
  const out = path.join(jobDir, `rclip_${index}.mp4`);
  const duration = clip.end_sec - clip.start_sec;
  await ffmpeg([
    '-threads', '2',
    '-ss', clip.start_sec.toFixed(3),
    '-t', (duration + 0.2).toFixed(3),
    '-i', videoPath,
    // tpad: si el plano llega al final del bruto, se repite el último fotograma para que el clip tenga
    // exactamente clipFrames(clip) fotogramas, los mismos que cuentan el visor y la línea de tiempo.
    '-filter_complex', `${baseVideoFilter(info, WIDTH, HEIGHT)};[base]${PREPROCESS_GRADE},${END_PAD}[v]`,
    '-map', '[v]',
    '-an',
    '-frames:v', String(clipFrames(clip)),
    ...encodeArgs(18),
    out,
  ]);
  return out;
}

export interface RemotionRenderResult {
  outputPath: string;
  duration: number;
  clips: SanitizedClip[];
  coverage: CoverageReport[];
  hasMusic: boolean;
  music: string | null;
  musicId: string | null;
  logoUsed: boolean;
  props: ReelProps;
  art: { visual_style: string; hook_variant: string; music_mood: string; engine: 'remotion'; template: TemplateId };
  /** Fase 0: tiempos por fase (preprocesado FFmpeg, bundle + composición, render), solo informativos. */
  timings_ms: Record<string, number>;
}

/**
 * REMOTION_CONCURRENCY acotada a lo que la máquina aguanta: Remotion rechaza valores por encima del número
 * de núcleos (y entonces el trabajo caería a FFmpeg), y cada pestaña extra de Chrome a 1080x1920 suma
 * ~400 MB sobre los ~1.4 GB medidos con una sola.
 */
export function effectiveConcurrency(): number {
  const wanted = Math.max(1, Math.floor(Number(process.env.REMOTION_CONCURRENCY?.trim()) || 1));
  const byCpu = Math.max(1, os.cpus().length);
  const byMemory = Math.max(1, Math.floor((availableMemoryBytes() - 1.4 * 1024 ** 3) / (0.4 * 1024 ** 3)) + 1);
  const value = Math.min(wanted, byCpu, byMemory);
  if (value < wanted) {
    console.warn(`[remotion] REMOTION_CONCURRENCY=${wanted} reducido a ${value} (núcleos: ${byCpu}, memoria permite: ${byMemory}).`);
  }
  return value;
}

let bundlePromise: Promise<string> | null = null;
export const PREBUILT_BUNDLE_DIR = process.env.REMOTION_BUNDLE_DIR || path.join(PROJECT_ROOT, 'build', 'remotion-bundle');

/**
 * Bundle precompilado (`npm run remotion:bundle`, se hace en la build de Docker) si existe: compilar con
 * webpack en caliente cuesta ~640 MB medidos. Si no existe, se compila una vez por proceso y se reutiliza.
 */
function getBundle(): Promise<string> {
  if (existsSync(path.join(PREBUILT_BUNDLE_DIR, 'index.html'))) return Promise.resolve(PREBUILT_BUNDLE_DIR);
  bundlePromise ??= import('@remotion/bundler')
    .then(({ bundle }) => bundle({ entryPoint: ENTRY_POINT, webpackOverride: (config) => config }))
    .catch((err) => {
      bundlePromise = null;
      throw err;
    });
  return bundlePromise;
}

/**
 * Tiempo máximo de todo el render con Remotion (fase 2), de RENDER_TIMEOUT_MS. Por defecto 10 min: la
 * línea base midió 60–105 s por reel, así que solo salta si Chrome se cuelga. Mínimo 30 s.
 */
export function renderTimeoutMs(): number {
  const n = Number(process.env.RENDER_TIMEOUT_MS?.trim());
  return Number.isFinite(n) && n >= 30_000 ? Math.floor(n) : 600_000;
}

export class RenderTimeoutError extends Error {
  readonly code = 'RENDER_TIMEOUT';
  constructor(readonly timeoutMs: number, readonly phase: string) {
    super(`Remotion superó el tiempo máximo de ${Math.round(timeoutMs / 1000)} s (RENDER_TIMEOUT_MS) en la fase "${phase}"`);
  }
}

export async function renderReelWithRemotion(
  videoPath: string,
  plan: RenderPlan,
  jobId: string,
  jobDir: string,
  options: {
    brand: BrandConfig;
    port: number;
    info?: VideoInfo;
    onProgress?: (fraction: number, step: string) => void;
    /** Plan editado por una persona (/api/render): se respeta sin reglas editoriales automáticas. */
    manual?: boolean;
  },
): Promise<RemotionRenderResult> {
  const { brand, port, onProgress } = options;
  // Plazo único para todo el render: se comprueba entre fases y cancela Chrome si se agota durante el render.
  const timeoutMs = renderTimeoutMs();
  const deadline = Date.now() + timeoutMs;
  const remaining = (phase: string) => {
    const left = deadline - Date.now();
    if (left <= 0) throw new RenderTimeoutError(timeoutMs, phase);
    return left;
  };
  const info = options.info ?? (await probeVideo(videoPath));
  const style = getStyle(plan.visual_style);
  const template = templateFor(style.id);
  const { art, coverage } = editPlan(plan, info.duration, options.manual === true);
  const urls = assetUrls(port);
  const files: string[] = [];
  const timings: Record<string, number> = {};
  let t0 = Date.now();
  const lap = (name: string) => {
    timings[name] = Date.now() - t0;
    t0 = Date.now();
  };

  // Fase 1: FFmpeg
  const clips: ReelClip[] = [];
  for (const [i, clip] of art.clips.entries()) {
    onProgress?.((i / art.clips.length) * 0.3, `Preparando clip ${i + 1} de ${art.clips.length}`);
    remaining('preprocesado');
    const file = await preprocessClip(videoPath, info, clip, i, jobDir);
    files.push(file);
    clips.push({
      src: urls.jobFile(jobId, path.basename(file)),
      // Calculado de cero desde el plan (no del archivo): misma cifra que el visor del editor.
      durationInFrames: clipFrames(clip),
      importance: clip.importance,
      transitionIn: transitionFor(template, clip.transition_in),
      layout: clip.text_layout,
      animation: clip.text_animation,
      ...clipTexts(clip, i, plan.hook_title),
    });
  }

  const music = resolveMusicFile(plan.selected_music_id, style.id, { anyStyle: options.manual === true });
  // Solo fuentes propias de la agencia (assets/fonts/...): si no hay, cada plantilla usa su pareja tipográfica.
  const fonts = agencyFontFiles(style);
  const customFont = (file: string | null) => (file ? urls.staticFile(file) : null);
  const endCardBackground = await extractEndCardFrame(files, art.clips, jobDir);
  const logoUsed = Boolean(brand.logoPath);
  const props: ReelProps = {
    visualStyle: template,
    hookVariant: art.hook_variant,
    clips,
    brandConfig: {
      agencyName: brand.agencyName,
      primaryColor: brand.primaryColor,
      accentColor: brand.accentColor,
      // Logo subido en el editor (carpeta del trabajo) o el de brand.json.
      logoUrl: logoUsed ? (brand.logoPath!.startsWith(jobDir) ? urls.jobFile(jobId, path.basename(brand.logoPath!)) : urls.logo) : null,
      watermark: brand.watermark !== false,
      ctaText: brand.ctaText,
      showPrice: brand.showPrice,
    },
    musicUrl: music.file ? urls.staticFile(music.file) : null,
    fonts: { titleUrl: customFont(fonts.title), bodyUrl: customFont(fonts.body) },
    endCard: {
      headline: plan.end_card.headline,
      detailsLine: plan.end_card.details_line,
      cta: plan.end_card.cta,
      backgroundUrl: endCardBackground ? urls.jobFile(jobId, path.basename(endCardBackground)) : null,
    },
  };

  // last-props.json: `npm run studio:last` abre este reel para retocar textos o clips a mano.
  const propsJson = JSON.stringify(props, null, 2);
  await fs.writeFile(path.join(jobDir, 'props.json'), propsJson, 'utf8');
  await fs.writeFile(LAST_PROPS_FILE, propsJson, 'utf8').catch(() => undefined);

  lap('preprocess');
  // Fase 2: Remotion
  onProgress?.(0.32, 'Preparando composición (Remotion)');
  const [serveUrl, renderer] = await Promise.all([getBundle(), import('@remotion/renderer')]);
  const browserExecutable = process.env.REMOTION_BROWSER_EXECUTABLE || null;
  const composition = await withDeadline(
    renderer.selectComposition({ serveUrl, id: COMPOSITION_ID, inputProps: props, browserExecutable, logLevel: 'error' }),
    remaining('composición'),
    () => new RenderTimeoutError(timeoutMs, 'composición'),
  );
  const outputPath = path.join(jobDir, 'reel.mp4');
  lap('bundle_and_composition');
  // Cancelación limpia: renderMedia cierra Chrome y sus procesos al recibir la señal.
  const { cancelSignal, cancel } = renderer.makeCancelSignal();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    cancel();
  }, remaining('render'));
  try {
    await renderMedia();
  } catch (err) {
    if (timedOut) {
      await fs.rm(outputPath, { force: true });
      throw new RenderTimeoutError(timeoutMs, 'render');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
  async function renderMedia() {
    await renderer.renderMedia({
      cancelSignal,
      composition,
      serveUrl,
      codec: 'h264',
      pixelFormat: 'yuv420p',
      crf: 20,
      outputLocation: outputPath,
      inputProps: props,
      browserExecutable,
      // Memoria acotada (pico medido 2.2 GB -> 1.4 GB sin perder velocidad): una pestaña de Chrome,
      // sin codificación en paralelo y caché de fotogramas pequeña.
      concurrency: effectiveConcurrency(),
      disallowParallelEncoding: true,
      offthreadVideoCacheSizeInBytes: 64 * 1024 * 1024,
      offthreadVideoThreads: 1,
      x264Preset: 'veryfast',
      // Sin esto la salida es yuvj420p (rango completo); bt709 da yuv420p en rango TV, el estándar de redes.
      colorSpace: 'bt709',
      licenseKey: process.env.REMOTION_LICENSE_KEY || null,
      logLevel: 'error',
      onProgress: ({ progress }) => onProgress?.(0.35 + progress * 0.63, `Renderizando con Remotion ${Math.round(progress * 100)}%`),
    });
  }

  lap('render');
  return {
    outputPath,
    timings_ms: timings,
    duration: Math.round((computeDurationInFrames(props) / FPS) * 100) / 100,
    clips: art.clips,
    coverage,
    hasMusic: music.file !== null,
    music: music.file ? path.relative(ASSETS_DIR, music.file) : null,
    musicId: music.trackId,
    logoUsed,
    props,
    art: { visual_style: style.id, hook_variant: art.hook_variant, music_mood: art.music_mood, engine: 'remotion', template },
  };
}

/** Corta una promesa que no termina (p. ej. Chrome colgado al abrir la composición). */
function withDeadline<T>(promise: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(onTimeout()), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
