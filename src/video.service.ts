import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { defaultBrandConfig, type BrandConfig } from './brand';

const execFileAsync = promisify(execFile);

const OUT_W = 720;
const OUT_H = 1280;
const END_CARD_SEC = 3;
const MUSIC_FADE_SEC = 1.5;
const MAX_LINE_CHARS = 24;
const FRAME_COUNT = 26;

const ASSETS_DIR = path.resolve(__dirname, '..', 'assets');
const FALLBACK_FONTS = [
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  'C:/Windows/Fonts/arialbd.ttf',
  '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
];

// Render free tiene 512 MB: limitamos hilos de decodificación/codificación y usamos preset rápido.
// Todos los segmentos comparten estos parámetros para que el concat demuxer pueda copiar sin recodificar.
const ENCODE_ARGS = [
  '-r', '30',
  '-pix_fmt', 'yuv420p',
  '-c:v', 'libx264',
  '-profile:v', 'main',
  '-preset', 'veryfast',
  '-crf', '23',
  '-threads', '2',
  '-video_track_timescale', '30000',
];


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

export interface ClipPlan {
  start_sec: number;
  end_sec: number;
  caption: string;
}

export interface RenderPlan {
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

export function wrapText(text: string, maxChars = MAX_LINE_CHARS): string[] {
  // GLUE une palabras que no deben separarse de línea (teléfonos "600 000 000", "3 hab", "450.000 €")
  // y evita que una línea empiece por el separador "·". Se vuelve a convertir en espacio al final.
  const GLUE = '\u0001';
  const clean = text
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(\d) (?=\d{3}(?!\d))/g, `$1${GLUE}`)
    .replace(/(\d) (?=(?:€|hab|baños?|aseos?|m²|m2|dorm))/gi, `$1${GLUE}`)
    .replace(/ ·/g, `${GLUE}·`);
  if (!clean) return [];
  const lines: string[] = [];
  let current = '';
  for (let word of clean.split(' ')) {
    while (word.length > maxChars) {
      if (current) {
        lines.push(current);
        current = '';
      }
      lines.push(word.slice(0, maxChars));
      word = word.slice(maxChars);
    }
    if (!word) continue;
    if (!current) current = word;
    else if (current.length + 1 + word.length <= maxChars) current += ` ${word}`;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.map((line) => line.split(GLUE).join(' '));
}

/** Ajusta los clips del modelo a la duración real; si no queda un plan usable, reparte el vídeo uniformemente. */
export function sanitizeClips(clips: ClipPlan[], duration: number): ClipPlan[] {
  const minLen = Math.min(1.5, duration);
  const maxLen = 4;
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
    valid.push({ start_sec: round2(start), end_sec: round2(end), caption: clip.caption ?? '' });
    if (valid.length === 7) break;
  }

  if (valid.length >= 3 || (duration < 6 && valid.length >= 1)) return valid;
  return fallbackClips(duration, clips.map((c) => c.caption ?? ''));
}

function fallbackClips(duration: number, captions: string[]): ClipPlan[] {
  const count = Math.max(1, Math.min(6, Math.floor(duration / 3)));
  const slot = duration / count;
  const len = Math.min(3, slot);
  return Array.from({ length: count }, (_, i) => {
    const start = i * slot + (slot - len) / 2;
    return { start_sec: round2(start), end_sec: round2(start + len), caption: captions[i] ?? '' };
  });
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** FFmpeg acepta '/' también en Windows: así evitamos el doble escapado de '\' y solo hay que proteger "C\:". */
function toFfmpegPath(p: string): string {
  return p.replace(/\\/g, '/');
}

function escapeFilterValue(value: string): string {
  return toFfmpegPath(value).replace(/:/g, '\\:').replace(/'/g, "\\'").replace(/%/g, '\\%');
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

function resolveFont(): string {
  const font = path.join(ASSETS_DIR, 'font.ttf');
  if (existsSync(font)) return font;
  const fallback = FALLBACK_FONTS.find((f) => existsSync(f));
  if (fallback) return fallback;
  throw new Error('No se encontró assets/font.ttf ni una fuente de respaldo.');
}

interface TextBlock {
  lines: string[];
  fontSize: number;
  color: string;
  boxColor: string;
}

interface BlockLayout {
  fontSize: number;
  pad: number;
  step: number;
  height: number;
}

function layoutBlock(block: TextBlock): BlockLayout {
  // drawtext no auto-ajusta: estimamos ~0.62 em por carácter para que la línea más larga quepa en ~88% del ancho.
  const longest = Math.max(...block.lines.map((l) => l.length));
  const fontSize = Math.min(block.fontSize, Math.floor((OUT_W * 0.88) / (longest * 0.62)));
  const pad = Math.round(fontSize * 0.32);
  const step = fontSize + pad * 2 + 6;
  return { fontSize, pad, step, height: block.lines.length * step - 6 };
}

/**
 * Cada línea va en su propio .txt y su propio drawtext: textfile= evita los problemas de escape de text=,
 * expansion=none impide que '%' se interprete, y una línea por filtro permite centrarlas sin text_align
 * (no disponible en el ffmpeg 5.x de Debian bookworm). `boxTop` es el borde superior de la primera caja.
 */
async function buildDrawtext(block: TextBlock, boxTop: number, jobDir: string, key: string, font: string): Promise<string[]> {
  const { fontSize, pad, step } = layoutBlock(block);
  const filters: string[] = [];

  for (const [i, line] of block.lines.entries()) {
    const file = path.join(jobDir, `${key}_${i}.txt`);
    await fs.writeFile(file, line, 'utf8');
    filters.push(
      [
        `drawtext=fontfile='${escapeFilterValue(font)}'`,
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

function centeredTop(block: TextBlock, centerY: number): number {
  return centerY - layoutBlock(block).height / 2;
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

// Logo de los clips: caja máx. 140x100 en (40,110). Se limita también el alto para que un logo vertical
// no invada el hook; con logo, el hook arranca justo debajo (y=230) en vez de centrarse en el 18%.
const CLIP_LOGO = { maxW: 140, maxH: 100, x: 40, y: 110 };
const HOOK_TOP_WITH_LOGO = CLIP_LOGO.y + CLIP_LOGO.maxH + 20;
// Logo de la end card: caja máx. 240x160 centrada en y=260 (ocupa como mucho 180–340).
const END_LOGO = { maxW: 240, maxH: 160, centerY: 260 };

interface RenderContext {
  jobDir: string;
  font: string;
  brand: BrandConfig;
  logo: string | null;
}

async function renderClip(
  videoPath: string,
  info: VideoInfo,
  clip: ClipPlan,
  index: number,
  hookTitle: string,
  ctx: RenderContext,
): Promise<string> {
  const out = path.join(ctx.jobDir, `clip_${index}.mp4`);
  const duration = clip.end_sec - clip.start_sec;
  const { primary, accent } = ctx.brand.ffmpeg;

  // Safe Zones de Reels/TikTok: el ~15% superior y ~25% inferior quedan tapados por la UI de la app,
  // así que el rótulo va al 70% de altura y el hook en la franja superior (18%).
  const texts: string[] = [];
  const captionLines = wrapText(clip.caption);
  if (captionLines.length) {
    const block: TextBlock = { lines: captionLines, fontSize: 46, color: accent, boxColor: `${primary}@0.75` };
    texts.push(...(await buildDrawtext(block, centeredTop(block, OUT_H * 0.7), ctx.jobDir, `caption_${index}`, ctx.font)));
  }
  const hookLines = index === 0 ? wrapText(hookTitle) : [];
  if (hookLines.length) {
    const block: TextBlock = { lines: hookLines, fontSize: 54, color: accent, boxColor: `${primary}@0.9` };
    const top = ctx.logo ? HOOK_TOP_WITH_LOGO : centeredTop(block, OUT_H * 0.18);
    texts.push(...(await buildDrawtext(block, top, ctx.jobDir, 'hook', ctx.font)));
  }

  const parts = [baseVideoFilter(info), `[base]${texts.length ? texts.join(',') : 'null'}[txt]`];
  if (ctx.logo) {
    parts.push(
      `[1:v]scale=w=${CLIP_LOGO.maxW}:h=${CLIP_LOGO.maxH}:force_original_aspect_ratio=decrease,format=rgba[logo]`,
      `[txt][logo]overlay=x=${CLIP_LOGO.x}:y=${CLIP_LOGO.y}:format=auto[v]`,
    );
  } else {
    parts.push('[txt]null[v]');
  }

  await ffmpeg([
    '-threads', '2',
    '-ss', clip.start_sec.toFixed(2),
    '-t', duration.toFixed(2),
    '-i', videoPath,
    ...(ctx.logo ? ['-i', ctx.logo] : []),
    '-filter_complex', parts.join(';'),
    '-map', '[v]',
    '-an',
    ...ENCODE_ARGS,
    out,
  ]);
  return out;
}

async function renderEndCard(plan: RenderPlan, ctx: RenderContext): Promise<string> {
  const out = path.join(ctx.jobDir, 'end_card.mp4');
  const { primary, accent } = ctx.brand.ffmpeg;
  const { headline, details_line, cta } = plan.end_card;

  const stack: Array<[string, TextBlock]> = [];
  const headlineLines = wrapText(headline);
  const detailLines = wrapText(details_line);
  const ctaLines = wrapText(cta);
  if (headlineLines.length) stack.push(['end_headline', { lines: headlineLines, fontSize: 56, color: accent, boxColor: `${primary}@0` }]);
  if (detailLines.length) stack.push(['end_details', { lines: detailLines, fontSize: 40, color: `${accent}@0.85`, boxColor: `${primary}@0` }]);
  if (ctaLines.length) stack.push(['end_cta', { lines: ctaLines, fontSize: 44, color: primary, boxColor: `${accent}@1` }]);

  const filters: string[] = [];
  // Zona útil: debajo del logo (o del nombre de la agencia) y por encima del 76%, fuera de la UI de la app.
  let regionTop = OUT_H * 0.24;
  if (ctx.logo) {
    regionTop = END_LOGO.centerY + END_LOGO.maxH / 2 + 50;
  } else if (ctx.brand.agencyName) {
    const agency: TextBlock = { lines: wrapText(ctx.brand.agencyName.toUpperCase()), fontSize: 30, color: `${accent}@0.8`, boxColor: `${primary}@0` };
    filters.push(...(await buildDrawtext(agency, centeredTop(agency, END_LOGO.centerY), ctx.jobDir, 'end_agency', ctx.font)));
    regionTop = END_LOGO.centerY + layoutBlock(agency).height / 2 + 60;
  }
  const regionBottom = OUT_H * 0.76;
  const gap = 36;
  const totalHeight = stack.reduce((sum, [, b]) => sum + layoutBlock(b).height, 0) + gap * Math.max(0, stack.length - 1);
  let y = Math.max(regionTop, (regionTop + regionBottom) / 2 - totalHeight / 2);

  if (!ctx.logo && !ctx.brand.agencyName) {
    filters.push(`drawbox=x=(iw-120)/2:y=${Math.round(y - 44)}:w=120:h=6:color=${accent}@0.9:t=fill`);
  }
  for (const [key, block] of stack) {
    filters.push(...(await buildDrawtext(block, y, ctx.jobDir, key, ctx.font)));
    y += layoutBlock(block).height + gap;
  }

  const textChain = filters.length ? filters.join(',') : 'null';
  const graph = ctx.logo
    ? [
        `[0:v]${textChain}[bgt]`,
        `[1:v]scale=w=${END_LOGO.maxW}:h=${END_LOGO.maxH}:force_original_aspect_ratio=decrease,format=rgba[lg]`,
        `[bgt][lg]overlay=x=(W-w)/2:y=${END_LOGO.centerY}-h/2:format=auto,fade=t=in:st=0:d=0.4[v]`,
      ].join(';')
    : `[0:v]${textChain},fade=t=in:st=0:d=0.4[v]`;

  await ffmpeg([
    '-f', 'lavfi',
    '-i', `color=c=${primary}:s=${OUT_W}x${OUT_H}:r=30:d=${END_CARD_SEC}`,
    ...(ctx.logo ? ['-i', ctx.logo] : []),
    '-filter_complex', graph,
    '-map', '[v]',
    '-t', String(END_CARD_SEC),
    ...ENCODE_ARGS,
    out,
  ]);
  return out;
}

async function mediaDuration(file: string): Promise<number> {
  const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
  return Number(out.trim()) || 0;
}

export interface RenderResult {
  outputPath: string;
  duration: number;
  clips: ClipPlan[];
  hasMusic: boolean;
  logoUsed: boolean;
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
  const ctx: RenderContext = {
    jobDir: outDir,
    font: resolveFont(),
    brand,
    // Se comprueba otra vez aquí por si el archivo se borró entre la lectura de brand.json y el render.
    logo: brand.logoPath && existsSync(brand.logoPath) ? brand.logoPath : null,
  };
  const clips = sanitizeClips(plan.clips, videoInfo.duration);
  const total = clips.length + 1;

  const segments: string[] = [];
  // Secuencial a propósito: un solo ffmpeg a la vez para no superar los 512 MB.
  for (const [i, clip] of clips.entries()) {
    segments.push(await renderClip(videoPath, videoInfo, clip, i, plan.hook_title, ctx));
    onProgress?.(i + 1, total);
  }
  segments.push(await renderEndCard(plan, ctx));
  onProgress?.(total, total);

  const listFile = path.join(outDir, 'concat.txt');
  await fs.writeFile(listFile, segments.map((s) => `file '${toFfmpegPath(s).replace(/'/g, "'\\''")}'`).join('\n'), 'utf8');

  let finalDuration = 0;
  for (const s of segments) finalDuration += await mediaDuration(s);

  const outputPath = path.join(outDir, 'reel.mp4');
  const music = path.join(ASSETS_DIR, 'music.mp3');
  const hasMusic = existsSync(music);
  const fadeStart = Math.max(0, finalDuration - MUSIC_FADE_SEC);

  const args = ['-f', 'concat', '-safe', '0', '-i', listFile];
  if (hasMusic) {
    args.push(
      '-stream_loop', '-1', '-i', music,
      '-map', '0:v', '-map', '1:a',
      '-c:v', 'copy',
      '-af', `afade=t=out:st=${fadeStart.toFixed(2)}:d=${MUSIC_FADE_SEC}`,
      '-c:a', 'aac', '-b:a', '128k',
      '-shortest',
      '-t', finalDuration.toFixed(2),
    );
  } else {
    args.push('-map', '0:v', '-c:v', 'copy');
  }
  args.push('-movflags', '+faststart', outputPath);
  await ffmpeg(args);

  return { outputPath, duration: round2(finalDuration), clips, hasMusic, logoUsed: ctx.logo !== null };
}
