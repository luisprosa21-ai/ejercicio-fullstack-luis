import fs from 'node:fs/promises';
import path from 'node:path';
import { luminance, type BrandConfig } from './brand';
import type { TextAnimation, TextLayout, VisualStyle } from './styles';

export const OUT_W = 720;
export const OUT_H = 1280;

/**
 * Safe Zones de Reels/TikTok (guía de Meta sobre 1080x1920, aplicada en proporción a 720x1280):
 * ~14% superior y ~24% inferior quedan bajo la UI de la app, y la columna derecha lleva los botones.
 */
export const SAFE = { top: Math.round(OUT_H * 0.14), bottom: Math.round(OUT_H * 0.76), left: 48, rightUi: 110 };

/** FFmpeg acepta '/' también en Windows: así evitamos el doble escapado de '\' y solo hay que proteger "C\:". */
export function toFfmpegPath(p: string): string {
  return p.replace(/\\/g, '/');
}

export function escapeFilterValue(value: string): string {
  return toFfmpegPath(value).replace(/:/g, '\\:').replace(/'/g, "\\'").replace(/%/g, '\\%');
}

export function wrapText(text: string, maxChars = 24): string[] {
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

export interface Fonts {
  title: string;
  body: string;
}

export type TextPlacement = Exclude<TextLayout, 'clean_no_text'>;

export interface TextOverlayInput {
  layout: TextPlacement;
  animation: TextAnimation;
  title: string;
  subtitle: string;
  /** Segundo en que empieza a entrar el texto (variantes de hook). */
  delay: number;
  /** "left": el bloque entra desde el lateral (hook clean_reveal_side). */
  enterFrom: 'none' | 'left';
  style: VisualStyle;
  brand: BrandConfig;
  fonts: Fonts;
  jobDir: string;
  key: string;
}

interface LayoutSpec {
  titleSize: number;
  subSize: number;
  maxChars: number;
  maxWidth: number;
  align: 'center' | 'left';
}

const LAYOUTS: Record<TextPlacement, LayoutSpec> = {
  center_bold: { titleSize: 56, subSize: 36, maxChars: 22, maxWidth: OUT_W * 0.86, align: 'center' },
  // Columna izquierda: se reserva la franja derecha de los botones de la app.
  lower_third_left: { titleSize: 50, subSize: 32, maxChars: 20, maxWidth: OUT_W - 70 - SAFE.rightUi, align: 'left' },
  top_badge: { titleSize: 46, subSize: 30, maxChars: 24, maxWidth: OUT_W * 0.86, align: 'center' },
};

const LEFT_X = 70;
const TOP_BADGE_Y = 220;
const LOWER_THIRD_BOTTOM = Math.round(OUT_H * 0.74);
const SLIDE_PX = 35;
const SIDE_PX = 80;
const FADE_SEC = 0.35;

/** drawtext no auto-ajusta: ~0.6 em por carácter para que la línea más larga quepa en el ancho disponible. */
function fitFont(lines: string[], base: number, maxWidth: number): number {
  const longest = Math.max(1, ...lines.map((l) => l.length));
  return Math.max(24, Math.min(base, Math.floor(maxWidth / (longest * 0.6))));
}

/** Rampa 0→1 entre `start` y `start+dur`, en sintaxis de expresiones de FFmpeg. */
function ramp(start: number, dur: number): string {
  return `clip((t-${start.toFixed(2)})/${dur.toFixed(2)},0,1)`;
}

/**
 * Velo degradado en bandas de drawbox (sin geq ni imágenes): barato en CPU y RAM.
 * `alphaAt(k)` da la opacidad de cada banda; con delay>0 las bandas se activan escalonadas
 * para que el plano se vea limpio antes de que entre el texto.
 */
function veil(top: number, bottom: number, alphaAt: (k: number, n: number) => number, delay: number): string[] {
  // 40 bandas: con menos se ven escalones; drawbox es tan barato que el coste es despreciable.
  const n = 40;
  const y0 = Math.max(0, Math.round(top));
  const y1 = Math.min(OUT_H, Math.round(bottom));
  const bandH = Math.max(1, Math.ceil((y1 - y0) / n));
  const filters: string[] = [];
  for (let k = 0; k < n; k++) {
    const alpha = alphaAt(k, n);
    if (alpha <= 0.01) continue;
    const enable = delay > 0 ? `:enable='gte(t,${(delay + (k / n) * 0.3).toFixed(3)})'` : '';
    filters.push(`drawbox=x=0:y=${y0 + k * bandH}:w=iw:h=${bandH}:color=black@${alpha.toFixed(3)}:t=fill${enable}`);
  }
  return filters;
}

function subtitleColor(brand: BrandConfig): string {
  // accentColor sobre el velo oscuro solo si es lo bastante claro; si no, blanco suave.
  return luminance(brand.accentColor) > 0.35 ? brand.ffmpeg.accent : 'white@0.85';
}

function barColor(brand: BrandConfig): string {
  return luminance(brand.primaryColor) > 0.12 ? brand.ffmpeg.primary : brand.ffmpeg.accent;
}

/**
 * Rótulos sin cajas opacas: velo degradado + drawtext (textfile=) con sombra suave y animación por `t`.
 * Cada línea va en su propio .txt: textfile= evita los problemas de escape de text= y expansion=none
 * impide que '%' se interprete.
 */
export async function buildTextOverlay(input: TextOverlayInput): Promise<string[]> {
  const spec = LAYOUTS[input.layout];
  const titleText = input.style.uppercaseTitles ? input.title.toLocaleUpperCase('es-ES') : input.title;
  const titleLines = wrapText(titleText, spec.maxChars);
  const subLines = wrapText(input.subtitle, spec.maxChars + 4);
  if (!titleLines.length && !subLines.length) return [];

  const titleSize = fitFont(titleLines, spec.titleSize, spec.maxWidth);
  const subSize = fitFont(subLines, spec.subSize, spec.maxWidth);
  const titleLh = Math.round(titleSize * 1.18);
  const subLh = Math.round(subSize * 1.25);
  const gap = titleLines.length && subLines.length ? 14 : 0;
  const blockH = titleLines.length * titleLh + gap + subLines.length * subLh;

  let blockTop: number;
  if (input.layout === 'center_bold') blockTop = Math.round(OUT_H * 0.48 - blockH / 2);
  else if (input.layout === 'top_badge') blockTop = TOP_BADGE_Y;
  else blockTop = LOWER_THIRD_BOTTOM - blockH;
  const blockBottom = blockTop + blockH;

  const filters: string[] = [];
  const d = input.delay;
  if (input.layout === 'center_bold') {
    filters.push(...veil(blockTop - 150, blockBottom + 150, (k, n) => 0.5 * Math.sin((Math.PI * (k + 0.5)) / n), d));
  } else if (input.layout === 'top_badge') {
    filters.push(...veil(OUT_H * 0.06, blockBottom + 130, (k, n) => 0.55 * (1 - k / n), d));
  } else {
    filters.push(...veil(blockTop - 180, OUT_H * 0.88, (k, n) => 0.62 * ((k + 1) / n), d));
  }

  const accentEnable = d > 0 ? `:enable='gte(t,${d.toFixed(2)})'` : '';
  if (input.layout === 'lower_third_left') {
    filters.push(`drawbox=x=${LEFT_X - 20}:y=${blockTop - 4}:w=5:h=${blockH + 8}:color=${barColor(input.brand)}@0.95:t=fill${accentEnable}`);
  } else if (input.style.accentLine) {
    filters.push(`drawbox=x=${OUT_W / 2 - 1}:y=${blockTop - 74}:w=3:h=54:color=${input.brand.ffmpeg.accent}@0.9:t=fill${accentEnable}`);
  }

  const lines: Array<{ text: string; font: string; size: number; color: string; y: number; start: number; dur: number }> = [];
  const titleStart = d;
  const subStart = input.animation === 'staggered' ? d + 0.3 : d;
  const dur = input.animation === 'staggered' ? 0.3 : FADE_SEC;
  titleLines.forEach((text, i) =>
    lines.push({ text, font: input.fonts.title, size: titleSize, color: 'white', y: blockTop + i * titleLh, start: titleStart, dur }),
  );
  subLines.forEach((text, i) =>
    lines.push({
      text,
      font: input.fonts.body,
      size: subSize,
      color: subtitleColor(input.brand),
      y: blockTop + titleLines.length * titleLh + gap + i * subLh,
      start: subStart,
      dur,
    }),
  );

  for (const [i, line] of lines.entries()) {
    const file = path.join(input.jobDir, `${input.key}_${i}.txt`);
    await fs.writeFile(file, line.text, 'utf8');
    const p = ramp(line.start, line.dur);
    const baseX = spec.align === 'center' ? '(w-text_w)/2' : String(LEFT_X);
    const x = input.enterFrom === 'left' ? `'${baseX}-${SIDE_PX}*pow(1-${p},2)'` : baseX;
    const y = input.animation === 'slide_up' ? `'${line.y}+${SLIDE_PX}*pow(1-${p},2)'` : String(line.y);
    filters.push(
      [
        `drawtext=fontfile='${escapeFilterValue(line.font)}'`,
        `textfile='${escapeFilterValue(file)}'`,
        'expansion=none',
        `fontsize=${line.size}`,
        `fontcolor=${line.color}`,
        'shadowcolor=black@0.55',
        'shadowx=0',
        'shadowy=2',
        `x=${x}`,
        `y=${y}`,
        `alpha='${p}'`,
      ].join(':'),
    );
  }
  return filters;
}
