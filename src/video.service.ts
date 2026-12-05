import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { defaultBrandConfig, type BrandConfig } from './brand';
import {
  getStyle,
  gradeFilter,
  sanitizeArtDirection,
  type ArtClip,
  type ArtDirection,
  type HookVariant,
  type MusicMood,
  type SanitizedClip,
  type VisualStyle,
} from './styles';
import { OUT_H, OUT_W, buildTextOverlay, escapeFilterValue, toFfmpegPath, wrapText, type Fonts } from './overlays';
import { FPS, buildTransitionGraph, planTimeline, type TimelineSegment } from './transitions';

export { wrapText } from './overlays';

const execFileAsync = promisify(execFile);

const END_CARD_SEC = 3;
const MUSIC_FADE_IN_SEC = 0.5;
const MUSIC_FADE_OUT_SEC = 1.2;
const FRAME_COUNT = 26;
const ZOOM_END = 1.035;
const FLASH = { minClipSec: 2.4, punchSec: 0.3, zoom: 1.12 };

const ASSETS_DIR = path.resolve(__dirname, '..', 'assets');
const FALLBACK_FONTS = [
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  'C:/Windows/Fonts/arialbd.ttf',
  '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
];

/**
 * "segments" (por defecto): cada xfade se renderiza aparte con 2 entradas y todo se une con concat demuxer.
 * "graph": un único filter_complex con todas las entradas; mismo resultado, pero ~430 MB de pico medidos,
 * inviable en Render free (512 MB). Solo para máquinas con más memoria.
 */
const TRANSITION_ENGINE: 'segments' | 'graph' = process.env.REEL_TRANSITIONS === 'graph' ? 'graph' : 'segments';

// Render free tiene 512 MB: limitamos hilos de decodificación/codificación y usamos preset rápido.
// Todos los segmentos comparten estos parámetros para que el concat demuxer pueda unirlos sin recodificar.
function encodeArgs(crf = 20): string[] {
  return [
    '-r', String(FPS),
    '-pix_fmt', 'yuv420p',
    '-c:v', 'libx264',
    '-profile:v', 'main',
    '-preset', 'veryfast',
    '-crf', String(crf),
    '-threads', '2',
    '-video_track_timescale', '30000',
  ];
}

export interface VideoInfo {
  duration: number;
  width: number;
  height: number;
  rotation: number;
  isVertical: boolean;
}

export interface ExtractedFrame {
  path: string;
  timestamp: number;
}

export type ClipPlan = ArtClip;

export interface RenderPlan extends ArtDirection {
  hook_title: string;
  clips: ClipPlan[];
  end_card: { headline: string; details_line: string; cta: string };
}

async function run(cmd: 'ffmpeg' | 'ffprobe', args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync(cmd, args, { maxBuffer: 16 * 1024 * 1024 });
    return stdout;
  } catch (err) {
    const e = err as { stderr?: string; message: string };
    const detail = (e.stderr || e.message).trim().split('\n').slice(-4).join(' | ');
    throw new Error(`${cmd} falló: ${detail}`);
  }
}

function ffmpeg(args: string[]): Promise<string> {
  return run('ffmpeg', ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', ...args]);
}

export async function probeVideo(videoPath: string): Promise<VideoInfo> {
  const out = await run('ffprobe', [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,duration:stream_tags=rotate:stream_side_data=rotation:format=duration',
    '-of', 'json',
    videoPath,
  ]);
  const data = JSON.parse(out) as {
    streams?: Array<{
      width?: number;
      height?: number;
      duration?: string;
      tags?: { rotate?: string };
      side_data_list?: Array<{ rotation?: number | string }>;
    }>;
    format?: { duration?: string };
  };
  const stream = data.streams?.[0];
  if (!stream?.width || !stream?.height) throw new Error('El archivo no contiene una pista de vídeo válida.');

  const duration = Number(data.format?.duration ?? stream.duration ?? 0);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('No se pudo determinar la duración del vídeo.');

  const sideRotation = stream.side_data_list?.find((s) => s.rotation !== undefined)?.rotation;
  const rotation = Number(stream.tags?.rotate ?? sideRotation ?? 0) || 0;

  // Los móviles graban en horizontal y marcan la rotación en metadata: ffmpeg autorrota al decodificar,
  // así que para decidir la composición hay que usar las dimensiones de visualización, no las codificadas.
  let { width, height } = stream;
  if (Math.abs(rotation) % 180 === 90) [width, height] = [height, width];

  return { duration, width, height, rotation, isVertical: height > width };
}

export async function extractFrames(videoPath: string, outDir: string, info?: VideoInfo): Promise<ExtractedFrame[]> {
  const { duration } = info ?? (await probeVideo(videoPath));
  await fs.mkdir(outDir, { recursive: true });

  const frames: ExtractedFrame[] = [];
  for (let i = 0; i < FRAME_COUNT; i++) {
    const timestamp = Number(((duration * (i + 0.5)) / FRAME_COUNT).toFixed(2));
    const framePath = path.join(outDir, `frame_${String(i).padStart(2, '0')}.jpg`);
    try {
      // Seek antes de -i (rápido) y un fotograma por proceso: memoria mínima y timestamp exacto.
      await ffmpeg([
        '-threads', '2',
        '-ss', timestamp.toFixed(2),
        '-i', videoPath,
        '-frames:v', '1',
        '-vf', 'scale=512:-2',
        '-q:v', '5', // ≈ JPEG calidad 70%
        framePath,
      ]);
      if (existsSync(framePath)) frames.push({ path: framePath, timestamp });
    } catch {
      // Un fotograma suelto ilegible (p. ej. el último) no debe tumbar el job.
    }
  }
  if (frames.length < 4) throw new Error('No se pudieron extraer fotogramas del vídeo.');
  return frames;
}

/** Ajusta los clips a la duración real y al ritmo de la familia; si no queda un plan usable, reparte el vídeo. */
export function sanitizeClips(clips: ClipPlan[], duration: number, rhythm = { min: 1.5, max: 4 }): ClipPlan[] {
  const minLen = Math.min(rhythm.min, duration);
  const maxLen = rhythm.max;
  const valid: ClipPlan[] = [];

  for (const clip of clips) {
    let start = Number(clip.start_sec);
    let end = Number(clip.end_sec);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (start >= duration - 0.5) continue; // el modelo apuntó fuera del vídeo: mejor descartar que repetir el final
    start = Math.min(Math.max(0, start), duration);
    end = Math.min(Math.max(0, end), duration);
    if (end < start) [start, end] = [end, start];
    if (end - start > maxLen) end = start + maxLen;
    if (end - start < minLen) {
      end = Math.min(duration, start + minLen);
      start = Math.max(0, end - minLen);
    }
    if (end - start < minLen - 0.01) continue;
    const s = start;
    const e = end;
    const duplicated = valid.some((v) => Math.min(e, v.end_sec) - Math.max(s, v.start_sec) > (e - s) * 0.5);
    if (duplicated) continue;
    valid.push({ ...clip, start_sec: round2(start), end_sec: round2(end), caption: clip.caption ?? '' });
    if (valid.length === 9) break;
  }

  if (valid.length >= 3 || (duration < 6 && valid.length >= 1)) return valid;
  return fallbackClips(duration, clips, (rhythm.min + rhythm.max) / 2);
}

function fallbackClips(duration: number, original: ClipPlan[], target: number): ClipPlan[] {
  const count = Math.max(1, Math.min(8, Math.floor(duration / target)));
  const slot = duration / count;
  const len = Math.min(target, slot);
  return Array.from({ length: count }, (_, i) => {
    const start = i * slot + (slot - len) / 2;
    return { ...(original[i] ?? { caption: '' }), start_sec: round2(start), end_sec: round2(start + len) };
  });
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export async function checkFfmpeg(): Promise<boolean> {
  try {
    await run('ffmpeg', ['-version']);
    await run('ffprobe', ['-version']);
    return true;
  } catch {
    return false;
  }
}

function resolveFont(candidates: readonly string[] = ['font.ttf']): string {
  for (const rel of candidates) {
    const file = path.join(ASSETS_DIR, rel);
    if (existsSync(file)) return file;
  }
  const fallback = FALLBACK_FONTS.find((f) => existsSync(f));
  if (fallback) return fallback;
  throw new Error('No se encontró assets/font.ttf ni una fuente de respaldo.');
}

function resolveFonts(style: VisualStyle): Fonts {
  return { title: resolveFont(style.fonts.title), body: resolveFont(style.fonts.body) };
}

/** Música por estado de ánimo: carpeta con varias pistas (rota al azar) -> archivo único -> música genérica. */
export function pickMusic(mood: MusicMood): string | null {
  const dir = path.join(ASSETS_DIR, 'music', mood);
  try {
    const tracks = readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.mp3'));
    if (tracks.length) return path.join(dir, tracks[Math.floor(Math.random() * tracks.length)]);
  } catch {
    // la carpeta no existe: siguiente opción
  }
  for (const file of [path.join(ASSETS_DIR, 'music', `${mood}.mp3`), path.join(ASSETS_DIR, 'music.mp3')]) {
    if (existsSync(file)) return file;
  }
  return null;
}

function baseVideoFilter(info: VideoInfo): string {
  if (info.isVertical) {
    return `[0:v]fps=30,scale=${OUT_W}:${OUT_H}:force_original_aspect_ratio=increase,crop=${OUT_W}:${OUT_H},setsar=1[base]`;
  }
  // Fondo desenfocado calculado a 180x320 y reescalado: el blur a resolución completa dispara la RAM.
  return [
    `[0:v]fps=30,split=2[bgsrc][fgsrc]`,
    `[bgsrc]scale=180:320:force_original_aspect_ratio=increase,crop=180:320,boxblur=10:2,scale=${OUT_W}:${OUT_H},setsar=1[bg]`,
    `[fgsrc]scale=${OUT_W}:-2,setsar=1[fg]`,
    `[bg][fg]overlay=(W-w)/2:(H-h)/2[base]`,
  ].join(';');
}

/**
 * Micro-zoom tipo gimbal sin zoompan (que remuestrea cada fotograma y es mucho más lento):
 * scale con eval=frame crece de 1.00 a 1.035 y crop recorta el centro a 720x1280.
 * Con quick_flash, los primeros 0.3 s van en un punch-in (1.12) y luego corta al plano estable.
 */
function zoomFilter(durationSec: number, flash: boolean): string {
  const z = flash
    ? `if(lt(t,${FLASH.punchSec}),${FLASH.zoom},1+${(ZOOM_END - 1).toFixed(3)}*(t-${FLASH.punchSec})/${(durationSec - FLASH.punchSec).toFixed(3)})`
    : `1+${(ZOOM_END - 1).toFixed(3)}*t/${durationSec.toFixed(3)}`;
  return `scale=w='trunc(${OUT_W}*(${z})/2)*2':h=-2:eval=frame,crop=${OUT_W}:${OUT_H}:(iw-${OUT_W})/2:(ih-${OUT_H})/2,setsar=1`;
}

// Logo de los clips: caja máx. 140x100 en (40,110), por encima de top_badge (y=220) y fuera de la UI.
const CLIP_LOGO = { maxW: 140, maxH: 100, x: 40, y: 110 };
// Logo de la end card: caja máx. 240x160 centrada en y=260 (ocupa como mucho 180–340).
const END_LOGO = { maxW: 240, maxH: 160, centerY: 260 };

interface RenderContext {
  jobDir: string;
  fonts: Fonts;
  brand: BrandConfig;
  style: VisualStyle;
  hookVariant: HookVariant;
  hookTitle: string;
  logo: string | null;
}

/** Qué texto lleva un clip y cómo entra. El primero muestra el hook según la variante elegida. */
function clipText(clip: SanitizedClip, index: number, ctx: RenderContext, durationSec: number) {
  if (index === 0) {
    const flash = ctx.hookVariant === 'quick_flash' && durationSec >= FLASH.minClipSec;
    if (ctx.hookVariant === 'clean_reveal_side') {
      return { layout: 'lower_third_left' as const, title: ctx.hookTitle, subtitle: clip.subtitle_detail, delay: 0.5, enterFrom: 'left' as const, flash };
    }
    return { layout: 'center_bold' as const, title: ctx.hookTitle, subtitle: clip.subtitle_detail, delay: flash ? FLASH.punchSec : 0, enterFrom: 'none' as const, flash };
  }
  if (clip.text_layout === 'clean_no_text') return null;
  const title = clip.caption || clip.subtitle_detail;
  if (!title) return null;
  return {
    layout: clip.text_layout,
    title,
    subtitle: clip.caption ? clip.subtitle_detail : '',
    delay: 0,
    enterFrom: 'none' as const,
    flash: false,
  };
}

async function renderClip(videoPath: string, info: VideoInfo, clip: SanitizedClip, index: number, ctx: RenderContext): Promise<string> {
  const out = path.join(ctx.jobDir, `clip_${index}.mp4`);
  const durationSec = clip.end_sec - clip.start_sec;
  const frames = Math.max(1, Math.round(durationSec * FPS));
  const text = clipText(clip, index, ctx, durationSec);

  const overlay = text
    ? await buildTextOverlay({
        ...text,
        animation: clip.text_animation,
        style: ctx.style,
        brand: ctx.brand,
        fonts: ctx.fonts,
        jobDir: ctx.jobDir,
        key: `clip${index}`,
      })
    : [];

  const build = (cinematic: boolean) => {
    const look = cinematic ? `${zoomFilter(durationSec, text?.flash ?? false)},${gradeFilter(ctx.style)}` : ctx.style.grade;
    const parts = [baseVideoFilter(info), `[base]${[look, ...overlay].join(',')}[txt]`];
    if (ctx.logo) {
      parts.push(
        `[1:v]scale=w=${CLIP_LOGO.maxW}:h=${CLIP_LOGO.maxH}:force_original_aspect_ratio=decrease,format=rgba[logo]`,
        `[txt][logo]overlay=x=${CLIP_LOGO.x}:y=${CLIP_LOGO.y}:format=auto[v]`,
      );
    } else {
      parts.push('[txt]null[v]');
    }
    return [
      '-threads', '2',
      '-ss', clip.start_sec.toFixed(3),
      '-t', (durationSec + 0.2).toFixed(3),
      '-i', videoPath,
      ...(ctx.logo ? ['-i', ctx.logo] : []),
      '-filter_complex', parts.join(';'),
      '-map', '[v]',
      '-an',
      '-frames:v', String(frames),
      ...encodeArgs(),
      out,
    ];
  };

  try {
    await ffmpeg(build(true));
  } catch (err) {
    // Red de seguridad: si una versión antigua de FFmpeg rechaza el zoom dinámico, el clip sale sin él.
    console.warn(`[render] clip ${index}: se reintenta sin micro-zoom (${(err as Error).message.slice(0, 160)})`);
    await ffmpeg(build(false));
  }
  return out;
}

interface TextBlock {
  lines: string[];
  fontSize: number;
  color: string;
  boxColor: string;
  font: string;
}

function layoutBlock(block: TextBlock) {
  const longest = Math.max(...block.lines.map((l) => l.length));
  const fontSize = Math.min(block.fontSize, Math.floor((OUT_W * 0.88) / (longest * 0.62)));
  const pad = Math.round(fontSize * 0.32);
  const step = fontSize + pad * 2 + 6;
  return { fontSize, pad, step, height: block.lines.length * step - 6 };
}

async function drawBlock(block: TextBlock, boxTop: number, jobDir: string, key: string): Promise<string[]> {
  const { fontSize, pad, step } = layoutBlock(block);
  const filters: string[] = [];
  for (const [i, line] of block.lines.entries()) {
    const file = path.join(jobDir, `${key}_${i}.txt`);
    await fs.writeFile(file, line, 'utf8');
    filters.push(
      [
        `drawtext=fontfile='${escapeFilterValue(block.font)}'`,
        `textfile='${escapeFilterValue(file)}'`,
        'expansion=none',
        `fontsize=${fontSize}`,
        `fontcolor=${block.color}`,
        'box=1',
        `boxcolor=${block.boxColor}`,
        `boxborderw=${pad}`,
        'x=(w-text_w)/2',
        `y=${Math.round(boxTop + pad + i * step)}`,
      ].join(':'),
    );
  }
  return filters;
}

/** End card corporativa: fondo primaryColor, logo centrado, titular, divisor en accentColor, datos y CTA. */
async function renderEndCard(plan: RenderPlan, ctx: RenderContext): Promise<string> {
  const out = path.join(ctx.jobDir, 'end_card.mp4');
  const { primary, accent } = ctx.brand.ffmpeg;
  const { headline, details_line, cta } = plan.end_card;
  const headlineText = ctx.style.uppercaseTitles ? headline.toLocaleUpperCase('es-ES') : headline;
  const clear = `${primary}@0`;

  const stack: Array<[string, TextBlock | 'divider']> = [];
  const headlineLines = wrapText(headlineText);
  const detailLines = wrapText(details_line);
  const ctaLines = wrapText(cta);
  if (headlineLines.length) stack.push(['end_headline', { lines: headlineLines, fontSize: 56, color: accent, boxColor: clear, font: ctx.fonts.title }]);
  if (headlineLines.length && (detailLines.length || ctaLines.length)) stack.push(['divider', 'divider']);
  if (detailLines.length) stack.push(['end_details', { lines: detailLines, fontSize: 40, color: `${accent}@0.85`, boxColor: clear, font: ctx.fonts.body }]);
  if (ctaLines.length) stack.push(['end_cta', { lines: ctaLines, fontSize: 44, color: primary, boxColor: `${accent}@1`, font: ctx.fonts.title }]);

  const filters: string[] = [];
  // Zona útil: debajo del logo (o del nombre de la agencia) y por encima del 76%, fuera de la UI de la app.
  let regionTop = OUT_H * 0.24;
  if (ctx.logo) {
    regionTop = END_LOGO.centerY + END_LOGO.maxH / 2 + 50;
  } else if (ctx.brand.agencyName) {
    const agency: TextBlock = { lines: wrapText(ctx.brand.agencyName.toUpperCase()), fontSize: 30, color: `${accent}@0.8`, boxColor: clear, font: ctx.fonts.body };
    const h = layoutBlock(agency).height;
    filters.push(...(await drawBlock(agency, END_LOGO.centerY - h / 2, ctx.jobDir, 'end_agency')));
    regionTop = END_LOGO.centerY + h / 2 + 60;
  }
  const regionBottom = OUT_H * 0.76;
  const gap = 36;
  const DIVIDER_H = 3;
  const heightOf = (b: TextBlock | 'divider') => (b === 'divider' ? DIVIDER_H : layoutBlock(b).height);
  const totalHeight = stack.reduce((sum, [, b]) => sum + heightOf(b), 0) + gap * Math.max(0, stack.length - 1);
  let y = Math.max(regionTop, (regionTop + regionBottom) / 2 - totalHeight / 2);

  for (const [key, block] of stack) {
    if (block === 'divider') {
      filters.push(`drawbox=x=(iw-96)/2:y=${Math.round(y)}:w=96:h=${DIVIDER_H}:color=${accent}@0.9:t=fill`);
    } else {
      filters.push(...(await drawBlock(block, y, ctx.jobDir, key)));
    }
    y += heightOf(block) + gap;
  }

  const textChain = filters.length ? filters.join(',') : 'null';
  const graph = ctx.logo
    ? [
        `[0:v]${textChain}[bgt]`,
        `[1:v]scale=w=${END_LOGO.maxW}:h=${END_LOGO.maxH}:force_original_aspect_ratio=decrease,format=rgba[lg]`,
        `[bgt][lg]overlay=x=(W-w)/2:y=${END_LOGO.centerY}-h/2:format=auto[v]`,
      ].join(';')
    : `[0:v]${textChain}[v]`;

  await ffmpeg([
    '-f', 'lavfi',
    '-i', `color=c=${primary}:s=${OUT_W}x${OUT_H}:r=${FPS}:d=${END_CARD_SEC}`,
    ...(ctx.logo ? ['-i', ctx.logo] : []),
    '-filter_complex', graph,
    '-map', '[v]',
    '-frames:v', String(END_CARD_SEC * FPS),
    ...encodeArgs(),
    out,
  ]);
  return out;
}

async function countFrames(file: string): Promise<number> {
  const out = await run('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-count_packets',
    '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file,
  ]);
  return Number.parseInt(out.trim(), 10) || 0;
}

function concatList(files: string[]): string {
  return files.map((f) => `file '${toFfmpegPath(f).replace(/'/g, "'\\''")}'`).join('\n');
}

/**
 * Montaje por piezas (bajo consumo): cada transición xfade se renderiza con solo 2 entradas
 * (cola del segmento anterior + cabeza del siguiente) y el resto se une con concat demuxer sin recodificar.
 */
async function composeSegments(files: string[], segments: TimelineSegment[], jobDir: string): Promise<string[]> {
  const timeline = planTimeline(segments);
  const pieces: string[] = [];
  for (const [n, piece] of timeline.pieces.entries()) {
    if (piece.kind === 'body') {
      const seg = segments[piece.segment];
      if (piece.startFrame === 0 && piece.endFrame === seg.frames) {
        pieces.push(files[piece.segment]);
        continue;
      }
      const out = path.join(jobDir, `piece_${n}_body.mp4`);
      await ffmpeg([
        '-threads', '2', '-i', files[piece.segment],
        '-vf', `trim=start_frame=${piece.startFrame}:end_frame=${piece.endFrame},setpts=PTS-STARTPTS`,
        '-frames:v', String(piece.endFrame - piece.startFrame),
        ...encodeArgs(),
        out,
      ]);
      pieces.push(out);
    } else {
      const from = segments[piece.from];
      const out = path.join(jobDir, `piece_${n}_xfade.mp4`);
      const dur = (piece.frames / FPS).toFixed(4);
      await ffmpeg([
        '-threads', '2', '-i', files[piece.from],
        '-threads', '2', '-i', files[piece.to],
        '-filter_complex',
        [
          `[0:v]trim=start_frame=${from.frames - piece.frames},setpts=PTS-STARTPTS,settb=1/30000[a]`,
          `[1:v]trim=end_frame=${piece.frames},setpts=PTS-STARTPTS,settb=1/30000[b]`,
          `[a][b]xfade=transition=${piece.transition}:duration=${dur}:offset=0,format=yuv420p[v]`,
        ].join(';'),
        '-map', '[v]',
        '-frames:v', String(piece.frames),
        ...encodeArgs(),
        out,
      ]);
      pieces.push(out);
    }
  }
  return pieces;
}

export interface RenderResult {
  outputPath: string;
  duration: number;
  clips: SanitizedClip[];
  hasMusic: boolean;
  music: string | null;
  logoUsed: boolean;
  art: { visual_style: string; hook_variant: HookVariant; music_mood: MusicMood; engine: 'segments' | 'graph' };
}

export interface RenderOptions {
  info?: VideoInfo;
  onProgress?: (done: number, total: number) => void;
  brand?: BrandConfig;
}

export async function renderReel(
  videoPath: string,
  plan: RenderPlan,
  outDir: string,
  { info, onProgress, brand = defaultBrandConfig() }: RenderOptions = {},
): Promise<RenderResult> {
  const videoInfo = info ?? (await probeVideo(videoPath));
  const style = getStyle(plan.visual_style);
  // El plan se vuelve a sanitizar aquí: el render nunca confía en el origen (IA, demo o tests).
  const art = sanitizeArtDirection(plan, sanitizeClips(plan.clips, videoInfo.duration, style.clipDuration));
  const ctx: RenderContext = {
    jobDir: outDir,
    fonts: resolveFonts(style),
    brand,
    style,
    hookVariant: art.hook_variant,
    hookTitle: plan.hook_title,
    // Se comprueba otra vez aquí por si el archivo se borró entre la lectura de brand.json y el render.
    logo: brand.logoPath && existsSync(brand.logoPath) ? brand.logoPath : null,
  };
  const total = art.clips.length + 2;

  const files: string[] = [];
  const segments: TimelineSegment[] = [];
  // Secuencial a propósito: un solo ffmpeg a la vez para no superar los 512 MB.
  for (const [i, clip] of art.clips.entries()) {
    const file = await renderClip(videoPath, videoInfo, clip, i, ctx);
    files.push(file);
    segments.push({ frames: await countFrames(file), transitionIn: clip.transition_in, xfadeSec: style.xfadeDuration });
    onProgress?.(i + 1, total);
  }
  const endCard = await renderEndCard(plan, ctx);
  files.push(endCard);
  segments.push({ frames: await countFrames(endCard), transitionIn: style.endTransition, xfadeSec: style.xfadeDuration });
  onProgress?.(total - 1, total);

  const timeline = planTimeline(segments);
  const finalDuration = timeline.totalFrames / FPS;
  const outputPath = path.join(outDir, 'reel.mp4');
  const music = pickMusic(art.music_mood);
  const audioArgs = (musicInput: number) =>
    music
      ? [
          '-map', `${musicInput}:a`,
          '-af', `afade=t=in:st=0:d=${MUSIC_FADE_IN_SEC},afade=t=out:st=${Math.max(0, finalDuration - MUSIC_FADE_OUT_SEC).toFixed(3)}:d=${MUSIC_FADE_OUT_SEC}`,
          '-c:a', 'aac', '-b:a', '128k',
        ]
      : [];
  const musicInputArgs = music ? ['-stream_loop', '-1', '-i', music] : [];

  if (TRANSITION_ENGINE === 'graph') {
    const { graph, out } = buildTransitionGraph(segments, timeline);
    await ffmpeg([
      ...files.flatMap((f) => ['-threads', '2', '-i', f]),
      ...musicInputArgs,
      '-filter_complex', graph,
      '-map', out,
      ...audioArgs(files.length),
      ...encodeArgs(21),
      '-t', finalDuration.toFixed(3),
      '-movflags', '+faststart',
      outputPath,
    ]);
  } else {
    const pieces = await composeSegments(files, segments, outDir);
    const listFile = path.join(outDir, 'concat.txt');
    await fs.writeFile(listFile, concatList(pieces), 'utf8');
    await ffmpeg([
      '-f', 'concat', '-safe', '0', '-i', listFile,
      ...musicInputArgs,
      '-map', '0:v', '-c:v', 'copy',
      ...audioArgs(1),
      '-t', finalDuration.toFixed(3),
      '-movflags', '+faststart',
      outputPath,
    ]);
  }
  onProgress?.(total, total);

  return {
    outputPath,
    duration: round2(finalDuration),
    clips: art.clips,
    hasMusic: music !== null,
    music: music ? path.relative(ASSETS_DIR, music) : null,
    logoUsed: ctx.logo !== null,
    art: { visual_style: style.id, hook_variant: art.hook_variant, music_mood: art.music_mood, engine: TRANSITION_ENGINE },
  };
}
