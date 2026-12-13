import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { BrandConfig } from './brand';
import { availableTracks, availableTrackFile, NO_MUSIC_ID } from './config/musicCatalog';
import { mentionsPrice } from './copy';
import { MANUAL_LIMITS, editPlan } from './edit';
import { replaceLocation } from './facts';
import { hasValidPrice, type ReelPlan } from './openai.service';
import { ROOM_TYPES, isRoomType } from './rooms';
import { STYLES, TEXT_LAYOUTS, VISUAL_STYLES, isTextLayout, isVisualStyle } from './styles';

/**
 * Editor en dos pasos (fase 3): /api/analyze deja el trabajo en revisión con este contenido y
 * /api/render recibe el plan editado, que aquí se valida antes de llegar a los renderizadores.
 * Nada de esto llama a la IA: todo se calcula con el plan ya analizado y FFmpeg.
 */

const run = promisify(execFile);

/** Longitudes recomendadas (aviso suave en el editor, nunca bloquean). */
export const RECOMMENDED = { hookWords: 4, titleWords: 5, subtitleWords: 4 } as const;

const TEXT_MAX = { hook: 80, caption: 80, subtitle: 60, room: 40, headline: 80, details: 160, cta: 60 } as const;

/** Miniatura de un instante del bruto (fotogramas en caché, cuantizados a 0,1 s). */
export async function frameAt(videoPath: string, framesDir: string, t: number, duration: number): Promise<string> {
  const clamped = Math.min(Math.max(0, t), Math.max(0, duration - 0.05));
  const ds = Math.round(clamped * 10);
  const out = path.join(framesDir, `f_${ds}.jpg`);
  if (existsSync(out)) return out;
  await fs.mkdir(framesDir, { recursive: true });
  // -ss antes de -i: búsqueda rápida, suficiente para una miniatura.
  await run('ffmpeg', ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-ss', (ds / 10).toFixed(1), '-i', videoPath, '-frames:v', '1', '-vf', 'scale=270:-2', '-q:v', '5', out], {
    timeout: 30_000,
  });
  return out;
}

export interface ReviewPayload {
  jobId: string;
  sourceDuration: number;
  plan: ReelPlan;
  coverage: Array<{ item: string; timestamp_sec: number; status: string }>;
  thumbnails: string[];
  styles: Array<{ id: string; brief: string; clipDuration: { min: number; max: number; hookMax: number }; transitions: readonly string[] }>;
  layouts: readonly string[];
  roomTypes: readonly string[];
  music: { selected: string | null; tracks: ReturnType<typeof availableTracks>; previewBase: string };
  brand: {
    agencyName: string;
    primaryColor: string;
    accentColor: string;
    hasLogo: boolean;
    logoPreview: string | null;
    ctaText: string | null;
    showPrice: boolean;
    priceAvailable: boolean;
    watermark: boolean;
  };
  limits: typeof MANUAL_LIMITS;
  recommended: typeof RECOMMENDED;
  warnings: string[];
}

/**
 * Plan de revisión: el mismo que renderizaría el modo automático (reglas editoriales aplicadas), pero
 * conservando el texto de los planos limpios para que el editor pueda volver a mostrarlo.
 */
export async function buildReview(
  jobId: string,
  plan: ReelPlan,
  videoPath: string,
  sourceDuration: number,
  framesDir: string,
  brand: BrandConfig,
  warnings: string[],
): Promise<ReviewPayload> {
  const { art, coverage } = editPlan(plan, sourceDuration, false, true);
  const reviewPlan: ReelPlan = {
    ...plan,
    visual_style: art.visual_style,
    hook_variant: art.hook_variant,
    music_mood: art.music_mood,
    clips: art.clips,
  };
  const mids = art.clips.map((c) => Math.round(((c.start_sec + c.end_sec) / 2) * 10) / 10);
  for (const t of mids) await frameAt(videoPath, framesDir, t, sourceDuration).catch(() => null);
  return {
    jobId,
    sourceDuration: Math.round(sourceDuration * 100) / 100,
    plan: reviewPlan,
    coverage,
    thumbnails: mids.map((t) => `/api/frame/${jobId}?t=${t}`),
    styles: VISUAL_STYLES.map((id) => ({
      id,
      brief: STYLES[id].brief,
      clipDuration: STYLES[id].clipDuration,
      transitions: STYLES[id].transitions,
    })),
    layouts: TEXT_LAYOUTS,
    roomTypes: ROOM_TYPES,
    music: { selected: plan.selected_music_id || null, tracks: availableTracks(), previewBase: `/api/music/${jobId}/` },
    brand: {
      agencyName: brand.agencyName,
      primaryColor: brand.primaryColor,
      accentColor: brand.accentColor,
      hasLogo: Boolean(brand.logoPath && existsSync(brand.logoPath)),
      logoPreview: brand.logoPath && existsSync(brand.logoPath) ? `/api/brand-logo/${jobId}` : null,
      ctaText: brand.ctaText,
      showPrice: brand.showPrice,
      priceAvailable: hasValidPrice(plan.property.price),
      watermark: brand.watermark !== false,
    },
    limits: MANUAL_LIMITS,
    recommended: RECOMMENDED,
    warnings,
  };
}

/** Texto del editor: sin caracteres de control ni etiquetas, espacios normalizados y longitud acotada. */
export function cleanText(value: unknown, max: number): string {
  return String(value ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u001F\u007F​-‏‪-‮⁠-⁤﻿]/g, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

const HEX = /^#[0-9a-f]{6}$/i;

export interface RenderRequest {
  plan: ReelPlan;
  brand: BrandConfig;
  errors: string[];
  /** Opciones aplicadas, para run.json. */
  options: Record<string, unknown>;
}

/**
 * Validación de seguridad del plan editado (/api/render). El cliente solo puede cambiar lo editable:
 * clips (tiempos, orden, estancia, layout, textos), hook, end card, estilo, música y marca. Los datos
 * del inmueble, el inventario y el análisis salen siempre del plan del servidor.
 */
export function validateRenderRequest(
  raw: unknown,
  base: ReelPlan,
  sourceDuration: number,
  baseBrand: BrandConfig,
  uploadedLogo: string | null,
): RenderRequest {
  const errors: string[] = [];
  const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const p = (body.plan && typeof body.plan === 'object' ? body.plan : {}) as Record<string, any>;
  const o = (body.options && typeof body.options === 'object' ? body.options : {}) as Record<string, any>;

  const rawClips: unknown[] = Array.isArray(p.clips) ? p.clips : [];
  if (rawClips.length < 1) errors.push('El reel necesita al menos un clip.');
  if (rawClips.length > MANUAL_LIMITS.maxClips) errors.push(`Como mucho ${MANUAL_LIMITS.maxClips} clips.`);

  const r2 = (n: number) => Math.round(n * 100) / 100;
  const clips = rawClips.slice(0, MANUAL_LIMITS.maxClips).map((c, i) => {
    const clip = (c && typeof c === 'object' ? c : {}) as Record<string, any>;
    const start = r2(Number(clip.start_sec));
    const end = r2(Number(clip.end_sec));
    const n = i + 1;
    if (!Number.isFinite(start) || !Number.isFinite(end)) errors.push(`Clip ${n}: inicio o fin no válidos.`);
    else {
      if (start < 0 || end > sourceDuration + 0.05) errors.push(`Clip ${n}: debe estar dentro del vídeo (0–${r2(sourceDuration)} s).`);
      if (end - start < MANUAL_LIMITS.minClipSec - 0.001) errors.push(`Clip ${n}: dura menos de ${MANUAL_LIMITS.minClipSec} s.`);
    }
    return {
      start_sec: Math.max(0, start),
      end_sec: Math.min(end, r2(sourceDuration)),
      caption: cleanText(clip.caption, TEXT_MAX.caption),
      subtitle_detail: cleanText(clip.subtitle_detail, TEXT_MAX.subtitle),
      room: cleanText(clip.room, TEXT_MAX.room),
      room_type: isRoomType(clip.room_type) ? clip.room_type : '',
      importance: clip.importance === 'hero' ? 'hero' : 'standard',
      block: cleanText(clip.block, 40),
      continuous_shot: clip.continuous_shot === true,
      ends_on_turn: false,
      transition_in: cleanText(clip.transition_in, 20),
      text_layout: isTextLayout(clip.text_layout) ? clip.text_layout : 'lower_third_left',
      text_animation: cleanText(clip.text_animation, 20),
    };
  });
  const total = clips.reduce((s, c) => s + Math.max(0, c.end_sec - c.start_sec), 0);
  if (total > MANUAL_LIMITS.maxTotalSec) errors.push(`El reel dura ${r2(total)} s: el máximo es ${MANUAL_LIMITS.maxTotalSec} s.`);

  const style = isVisualStyle(o.visualStyle) ? o.visualStyle : isVisualStyle(p.visual_style) ? p.visual_style : base.visual_style;
  const musicId = typeof o.musicId === 'string' ? o.musicId : base.selected_music_id ?? '';
  if (musicId && musicId !== NO_MUSIC_ID && !availableTrackFile(musicId)) errors.push('La música elegida no está disponible.');

  // Tarjeta final: textos editados y conmutadores.
  const ec = (p.end_card && typeof p.end_card === 'object' ? p.end_card : {}) as Record<string, any>;
  const showPrice = o.showPrice !== false && baseBrand.showPrice && hasValidPrice(base.property.price);
  const showLocation = o.showLocation !== false;
  const showArea = o.showArea !== false;
  const showCta = o.showCta !== false;
  let details = cleanText(ec.details_line ?? base.end_card.details_line, TEXT_MAX.details);
  let headline = cleanText(ec.headline ?? base.end_card.headline, TEXT_MAX.headline);
  const parts = (s: string) => s.split('·').map((x) => x.trim()).filter(Boolean);
  if (!showPrice) details = parts(details).filter((x) => !mentionsPrice(x, base.property.price)).join(' · ');
  if (!showArea) details = parts(details).filter((x) => !/\d\s*(m²|m2|metros)/i.test(x)).join(' · ');
  if (!showLocation && base.property.location) {
    // "Vilanova i la Geltrú, Barcelona": se quita la ubicación completa y cada una de sus partes.
    const names = [base.property.location, ...base.property.location.split(/[,(/)]/)].map((x) => x.trim()).filter((x) => x.length > 2);
    for (const name of names) {
      details = replaceLocation(details, name, null);
      headline = replaceLocation(headline, name, null);
    }
  }
  const cta = showCta ? cleanText(ec.cta ?? base.end_card.cta, TEXT_MAX.cta) : '';

  // Marca: color de acento (primaryColor es el que usan las plantillas para acentos), logo y marca de agua.
  const accent = typeof o.accentColor === 'string' && HEX.test(o.accentColor) ? o.accentColor : baseBrand.primaryColor;
  const logoChoice = o.logo === 'none' ? 'none' : o.logo === 'upload' && uploadedLogo ? 'upload' : 'brand';
  const brand: BrandConfig = {
    ...baseBrand,
    primaryColor: accent,
    ffmpeg: { ...baseBrand.ffmpeg, primary: `0x${accent.slice(1)}` },
    logoPath: logoChoice === 'none' ? null : logoChoice === 'upload' ? uploadedLogo : baseBrand.logoPath,
    watermark: o.watermark !== false,
    showPrice,
    // El CTA editado manda (también sobre el de brand.json); oculto = sin CTA.
    ctaText: null,
  };

  const plan: ReelPlan = {
    ...base,
    visual_style: style,
    selected_music_id: musicId || base.selected_music_id,
    music_reason: musicId && musicId !== base.selected_music_id ? 'Elegida en el editor' : base.music_reason,
    hook_title: cleanText(p.hook_title ?? base.hook_title, TEXT_MAX.hook),
    clips,
    end_card: {
      headline,
      details_line: details,
      cta,
    },
  };
  return {
    plan,
    brand,
    errors,
    options: { visualStyle: style, musicId, accentColor: accent, logo: logoChoice, watermark: brand.watermark, showPrice, showLocation, showArea, showCta, total_sec: r2(total) },
  };
}

/** Logo subido en el editor: solo PNG, JPEG o WebP reconocidos por su firma (no por la extensión). */
export function logoExtension(buf: Buffer): '.png' | '.jpg' | '.webp' | null {
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf.length > 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return '.webp';
  return null;
}
