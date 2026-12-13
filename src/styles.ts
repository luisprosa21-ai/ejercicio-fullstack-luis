import { roomKey } from './rooms';

/**
 * Catálogo cerrado de familias estéticas. gpt-5.4 elige familia y decisiones por clip; este módulo
 * garantiza que cualquier elección inválida o incoherente se reemplaza por un valor seguro de la familia,
 * de modo que el render con FFmpeg sea siempre determinista.
 */

export const VISUAL_STYLES = ['editorial_luxury', 'urban_dynamic', 'warm_minimal', 'bold_showcase'] as const;
export const TRANSITIONS = ['cut', 'fade', 'dissolve', 'smoothleft', 'slideleft', 'fadewhite', 'wipeleft'] as const;
export const TEXT_LAYOUTS = ['center_bold', 'lower_third_left', 'top_badge', 'clean_no_text'] as const;
export const TEXT_ANIMATIONS = ['fade_in', 'slide_up', 'staggered'] as const;
export const HOOK_VARIANTS = ['full_centered', 'clean_reveal_side', 'quick_flash'] as const;
export const MUSIC_MOODS = ['luxury_chill', 'warm_acoustic', 'upbeat_modern'] as const;

export type VisualStyleId = (typeof VISUAL_STYLES)[number];
export type Transition = (typeof TRANSITIONS)[number];
export type XfadeTransition = Exclude<Transition, 'cut'>;
export type TextLayout = (typeof TEXT_LAYOUTS)[number];
export type TextAnimation = (typeof TEXT_ANIMATIONS)[number];
export type HookVariant = (typeof HOOK_VARIANTS)[number];
export type MusicMood = (typeof MUSIC_MOODS)[number];

export interface VisualStyle {
  id: VisualStyleId;
  /** Descripción para el prompt de gpt-5.4. */
  brief: string;
  /**
   * Límites ESTRICTOS de duración por clip (segundos; ×30 = fotogramas). hookMax: máximo del clip 1.
   * Los impone sanitizeClips aunque el modelo no los respete.
   */
  clipDuration: { min: number; max: number; hookMax: number; secondaryMax?: number };
  grade: string;
  transitions: readonly Transition[];
  /** Transición que sustituye a una inválida cuando hay cambio de estancia. */
  defaultTransition: XfadeTransition;
  /** Transición hacia la end card ("cut" en urban: su end card ya entra animada). */
  endTransition: Transition;
  /** Máximo de transiciones animadas en todo el reel (nunca dos seguidas). Sin valor: sin límite. */
  maxAnimatedTransitions?: number;
  xfadeDuration: number;
  defaultAnimation: TextAnimation;
  defaultMood: MusicMood;
  /** Rotación de layouts usada para corregir repeticiones y en el modo demo. */
  layoutCycle: readonly Exclude<TextLayout, 'clean_no_text'>[];
  /** Fuentes candidatas relativas a assets/ (la primera que exista); siempre acaban en font.ttf. */
  fonts: { title: readonly string[]; body: readonly string[] };
  uppercaseTitles: boolean;
  /** warm_minimal: línea vertical fina de acento junto a los bloques de texto. */
  accentLine: boolean;
}

const UNSHARP = 'unsharp=5:5:0.45:5:5:0.0';

export const STYLES: Record<VisualStyleId, VisualStyle> = {
  editorial_luxury: {
    id: 'editorial_luxury',
    brief: 'Chalets, áticos y gama alta. Ritmo pausado, etalonaje cálido y elegante, tipografía editorial.',
    clipDuration: { min: 2.5, max: 4.0, hookMax: 3.0 },
    grade: 'eq=contrast=1.05:brightness=0.01:saturation=1.06',
    transitions: ['cut', 'fade', 'dissolve'],
    defaultTransition: 'dissolve',
    endTransition: 'fade',
    xfadeDuration: 0.4,
    defaultAnimation: 'fade_in',
    defaultMood: 'luxury_chill',
    layoutCycle: ['center_bold', 'lower_third_left', 'top_badge'],
    fonts: { title: ['fonts/editorial.ttf', 'font.ttf'], body: ['fonts/regular.ttf', 'font.ttf'] },
    uppercaseTitles: false,
    accentLine: false,
  },
  urban_dynamic: {
    id: 'urban_dynamic',
    brief: 'Alquileres y pisos para público joven. Ritmo ágil, color vivo, titulares Bold en mayúsculas.',
    // Estancias secundarias (segundo dormitorio, despacho, vestidor, baño): 75 fotogramas como máximo.
    clipDuration: { min: 1.5, max: 2.8, hookMax: 3.0, secondaryMax: 2.5 },
    grade: 'eq=contrast=1.08:brightness=0.02:saturation=1.14',
    // Mayoría de cortes secos; como mucho 2 slides en todo el reel y nunca seguidos.
    transitions: ['cut', 'slideleft'],
    defaultTransition: 'slideleft',
    endTransition: 'cut',
    maxAnimatedTransitions: 2,
    xfadeDuration: 0.2,
    defaultAnimation: 'slide_up',
    defaultMood: 'upbeat_modern',
    layoutCycle: ['lower_third_left', 'top_badge', 'center_bold'],
    fonts: { title: ['fonts/bold.ttf', 'font.ttf'], body: ['fonts/regular.ttf', 'font.ttf'] },
    uppercaseTitles: true,
    accentLine: false,
  },
  warm_minimal: {
    id: 'warm_minimal',
    brief: 'Viviendas familiares y luminosas. Ritmo equilibrado, imagen luminosa y limpia, línea vertical de acento.',
    clipDuration: { min: 2.0, max: 3.5, hookMax: 3.0, secondaryMax: 2.5 },
    grade: 'eq=contrast=1.04:brightness=0.03:saturation=1.08',
    // Sin wipes: solo corte o fundido corto (9 fotogramas).
    transitions: ['cut', 'fade'],
    defaultTransition: 'fade',
    endTransition: 'fade',
    xfadeDuration: 0.3,
    defaultAnimation: 'fade_in',
    defaultMood: 'warm_acoustic',
    layoutCycle: ['lower_third_left', 'center_bold', 'top_badge'],
    fonts: { title: ['fonts/regular.ttf', 'font.ttf'], body: ['fonts/regular.ttf', 'font.ttf'] },
    uppercaseTitles: false,
    accentLine: true,
  },
  bold_showcase: {
    id: 'bold_showcase',
    brief: 'Oportunidades, reformas e inversión. Ritmo directo, imagen nítida, mensajes contundentes.',
    // Comparte plantilla con urban_dynamic en Remotion: mismos límites de ritmo y de transiciones.
    clipDuration: { min: 1.5, max: 2.8, hookMax: 3.0 },
    grade: 'eq=contrast=1.07:brightness=0.02:saturation=1.10',
    transitions: ['cut', 'wipeleft', 'fade'],
    defaultTransition: 'wipeleft',
    endTransition: 'cut',
    maxAnimatedTransitions: 2,
    xfadeDuration: 0.25,
    defaultAnimation: 'staggered',
    defaultMood: 'upbeat_modern',
    layoutCycle: ['center_bold', 'top_badge', 'lower_third_left'],
    fonts: { title: ['fonts/bold.ttf', 'font.ttf'], body: ['fonts/regular.ttf', 'font.ttf'] },
    uppercaseTitles: true,
    accentLine: false,
  },
};

export const DEFAULT_STYLE: VisualStyleId = 'warm_minimal';
export const CLEAN_AFTER_HOOK_MAX = 3.0;

export function getStyle(id: unknown): VisualStyle {
  return STYLES[isVisualStyle(id) ? id : DEFAULT_STYLE];
}

/** Filtro de preprocesado común de la familia: etalonaje + nitidez. */
export function gradeFilter(style: VisualStyle): string {
  return `${style.grade},${UNSHARP}`;
}

const includes = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value);

export const isVisualStyle = (v: unknown): v is VisualStyleId => includes(VISUAL_STYLES, v);
export const isHookVariant = (v: unknown): v is HookVariant => includes(HOOK_VARIANTS, v);
export const isMusicMood = (v: unknown): v is MusicMood => includes(MUSIC_MOODS, v);
export const isTextLayout = (v: unknown): v is TextLayout => includes(TEXT_LAYOUTS, v);
export const isTextAnimation = (v: unknown): v is TextAnimation => includes(TEXT_ANIMATIONS, v);

/** Transición de entrada válida para la familia. El primer clip siempre entra en corte. */
export function sanitizeTransition(style: VisualStyle, value: unknown, index: number): Transition {
  if (index === 0) return 'cut';
  return includes(style.transitions, value) ? value : style.defaultTransition;
}

export interface ArtClip {
  start_sec: number;
  end_sec: number;
  caption: string;
  importance?: 'hero' | 'standard' | string;
  block?: string;
  /** Estancia concreta (salón, cocina, dormitorio principal, terraza...). */
  room?: string;
  /** living | kitchen | bedroom | bathroom | exterior | other (topes por estancia en src/clips.ts). */
  room_type?: string;
  continuous_shot?: boolean;
  /** El plano acaba en un giro brusco de cámara: el validador recorta sus últimos 0.4 s. */
  ends_on_turn?: boolean;
  subtitle_detail?: string;
  transition_in?: Transition | string;
  text_layout?: TextLayout | string;
  text_animation?: TextAnimation | string;
}

export interface ArtDirection {
  visual_style?: VisualStyleId | string;
  hook_variant?: HookVariant | string;
  music_mood?: MusicMood | string;
}

export interface SanitizedClip {
  start_sec: number;
  end_sec: number;
  caption: string;
  importance: 'hero' | 'standard';
  block: string;
  room: string;
  room_type: string;
  continuous_shot: boolean;
  ends_on_turn: boolean;
  subtitle_detail: string;
  transition_in: Transition;
  text_layout: TextLayout;
  text_animation: TextAnimation;
}

export interface SanitizedArt {
  visual_style: VisualStyleId;
  hook_variant: HookVariant;
  music_mood: MusicMood;
  clips: SanitizedClip[];
}

/**
 * Normaliza la dirección de arte completa:
 * - familia, hook y música válidos (o los de la familia por defecto);
 * - transiciones dentro de la familia y primer clip en corte;
 * - el primer clip nunca es "clean_no_text" (lleva el hook);
 * - planos "clean_no_text" según cleanShotRange (al menos 2 repartidos desde 7 clips), uno de ellos "hero",
 *   y nunca dos textos seguidos sobre la misma estancia
 *   (las mejores imágenes respiran sin texto encima);
 * - nunca 3 clips seguidos con el mismo layout;
 * - sin texto en los clips limpios.
 */
/** Planos limpios: 1–2 en reels cortos; desde 7 clips, al menos 2 bien repartidos (3 como mucho desde 10). */
export function cleanShotRange(clips: number): { min: number; max: number } {
  return { min: clips >= 7 ? 2 : 1, max: clips >= 10 ? 3 : 2 };
}

/** Dos clips seguidos de la misma estancia con texto: el segundo debe ir sin texto. */
function sameRoomText(out: SanitizedClip[], i: number): boolean {
  const room = roomKey(out[i].room);
  return i > 0 && room !== '' && room === roomKey(out[i - 1].room) && out[i - 1].text_layout !== 'clean_no_text' && out[i].text_layout !== 'clean_no_text';
}

/**
 * Aire visual: al menos un plano limpio "hero"; el número de planos limpios dentro de cleanShotRange,
 * sin dos seguidos y repartidos (cada nuevo hueco va lo más lejos posible de los demás); y nunca dos
 * textos seguidos sobre la misma estancia (esta regla prevalece sobre el máximo).
 */
const hasCopy = (c: SanitizedClip) => Boolean(c.caption.trim() || c.subtitle_detail.trim());

/** Layout con texto para un clip que deja de ser limpio: alterna con el último clip con texto anterior. */
function alternateTextLayout(out: SanitizedClip[], k: number): TextLayout {
  for (let j = k - 1; j >= 0; j--) {
    if (out[j].text_layout !== 'clean_no_text') return out[j].text_layout === 'lower_third_left' ? 'top_badge' : 'lower_third_left';
  }
  return 'lower_third_left';
}

/**
 * Nunca dos "clean_no_text" seguidos. En cada pareja se devuelve el texto al segundo clip si tiene copy
 * (título o dato) y no crea dos textos seguidos en la misma estancia; si no, al primero; si ninguno
 * cumple esa condición, al que tenga copy (esta regla prevalece). Si ninguno tiene copy no hay nada que
 * rotular: src/clips.ts ya descartó el segundo cuando eran la misma estancia, y el prompt pide
 * separarlos siempre con un clip con texto.
 */
function breakCleanRuns(out: SanitizedClip[]): void {
  const clean = (k: number) => out[k].text_layout === 'clean_no_text';
  const textNeighbourSameRoom = (k: number) =>
    (k - 1 >= 0 && !clean(k - 1) && sameRoomPair(out, k - 1, k)) || (k + 1 < out.length && !clean(k + 1) && sameRoomPair(out, k, k + 1));
  const give = (k: number) => (out[k].text_layout = alternateTextLayout(out, k));
  for (let i = 2; i < out.length; i++) {
    if (!clean(i) || !clean(i - 1)) continue;
    const order = [i, i - 1].filter((k) => k > 0 && hasCopy(out[k]));
    const k = order.find((x) => !textNeighbourSameRoom(x)) ?? order[0];
    if (k !== undefined) give(k);
  }
}

function sameRoomPair(out: SanitizedClip[], a: number, b: number): boolean {
  const room = roomKey(out[a].room);
  return room !== '' && room === roomKey(out[b].room);
}

function balanceCleanShots(out: SanitizedClip[], style: VisualStyle): void {
  const { min, max } = cleanShotRange(out.length);
  const length = (i: number) => out[i].end_sec - out[i].start_sec;
  const isClean = (i: number) => out[i].text_layout === 'clean_no_text';
  const indices = out.map((_, i) => i).filter((i) => i > 0);
  const withText = (i: number) => (out[i].text_layout = style.layoutCycle[i % style.layoutCycle.length]);

  // 1) Al menos un plano limpio "hero" (el hero más largo o, si no hay, el clip más largo).
  const heroes = indices.filter((i) => out[i].importance === 'hero');
  if (!heroes.some(isClean)) {
    const free = (i: number) => !isClean(i - 1) && !(i + 1 < out.length && isClean(i + 1));
    const base = heroes.length ? heroes : indices;
    const pool = base.some(free) ? base.filter(free) : base;
    out[pool.reduce((a, b) => (length(b) > length(a) ? b : a))].text_layout = 'clean_no_text';
  }

  // 2) Nunca dos textos seguidos sobre la misma estancia: obligatorios, cuentan para el reparto.
  const forced = new Set<number>();
  for (const i of indices) {
    if (sameRoomText(out, i)) {
      out[i].text_layout = 'clean_no_text';
      forced.add(i);
    }
  }

  // 3) Nunca dos planos limpios seguidos y como mucho "max": se conservan primero los obligatorios,
  //    luego los hero.
  breakCleanRuns(out);
  const clean = indices.filter(isClean);
  const rank = (i: number) => (forced.has(i) ? 2 : 0) + (out[i].importance === 'hero' ? 1 : 0);
  const keep = [...clean].sort((a, b) => rank(b) - rank(a) || a - b).slice(0, Math.max(max, forced.size));
  for (const i of clean) if (!keep.includes(i)) withText(i);

  // 4) Hasta "min": cada nuevo plano limpio en el hueco más alejado del hook y de los demás limpios,
  //    nunca junto a otro limpio; a igual distancia, el hero más largo.
  while (indices.filter(isClean).length < min) {
    const taken = [0, ...indices.filter(isClean)];
    const candidates = indices.filter((i) => !isClean(i) && !isClean(i - 1) && !(i + 1 < out.length && isClean(i + 1)));
    if (!candidates.length) break;
    const gap = (i: number) => Math.min(...taken.map((t) => Math.abs(t - i)));
    const best = candidates.reduce((a, b) => {
      const d = gap(b) - gap(a);
      if (d !== 0) return d > 0 ? b : a;
      const h = Number(out[b].importance === 'hero') - Number(out[a].importance === 'hero');
      return h > 0 || (h === 0 && length(b) > length(a)) ? b : a;
    });
    out[best].text_layout = 'clean_no_text';
  }
}

export function sanitizeArtDirection(art: ArtDirection, clips: ArtClip[], options: { keepText?: boolean } = {}): SanitizedArt {
  const style = getStyle(art.visual_style);
  const out: SanitizedClip[] = clips.map((clip, i) => ({
    start_sec: clip.start_sec,
    end_sec: clip.end_sec,
    caption: clip.caption ?? '',
    importance: clip.importance === 'hero' ? 'hero' : 'standard',
    block: (clip.block ?? '').trim(),
    room: (clip.room ?? '').trim(),
    room_type: (clip.room_type ?? '').trim(),
    continuous_shot: clip.continuous_shot === true,
    ends_on_turn: clip.ends_on_turn === true,
    subtitle_detail: (clip.subtitle_detail ?? '').trim(),
    transition_in: sanitizeTransition(style, clip.transition_in, i),
    text_layout: isTextLayout(clip.text_layout) ? clip.text_layout : style.layoutCycle[i % style.layoutCycle.length],
    text_animation: isTextAnimation(clip.text_animation) ? clip.text_animation : style.defaultAnimation,
  }));

  if (out[0]?.text_layout === 'clean_no_text') out[0].text_layout = 'center_bold';
  // warm_minimal: el hook va siempre en lower third, para no tapar el punto focal del plano de apertura
  // (vistas, piscina, fachada, salón) y diferenciarse del titular centrado de urban.
  if (out[0] && style.id === 'warm_minimal') out[0].text_layout = 'lower_third_left';

  // Transiciones con sentido editorial: dentro de un mismo bloque comercial, corte; al cambiar de
  // bloque, la transición animada de la familia. Solo cuando el plan trae bloques.
  for (let i = 1; i < out.length; i++) {
    const prev = normalizeBlock(out[i - 1].block);
    const cur = normalizeBlock(out[i].block);
    if (!prev || !cur) continue;
    if (prev === cur) out[i].transition_in = 'cut';
    else if (out[i].transition_in === 'cut') out[i].transition_in = style.defaultTransition;
  }

  // Tope de transiciones animadas (urban): se conservan las primeras y nunca dos seguidas; el resto, corte.
  if (style.maxAnimatedTransitions !== undefined) {
    let used = 0;
    for (let i = 1; i < out.length; i++) {
      if (out[i].transition_in === 'cut') continue;
      if (used >= style.maxAnimatedTransitions || out[i - 1].transition_in !== 'cut') out[i].transition_in = 'cut';
      else used++;
    }
  }

  if (out.length >= 3) balanceCleanShots(out, style);

  for (let i = 2; i < out.length; i++) {
    const layout = out[i].text_layout;
    if (layout !== 'clean_no_text' && layout === out[i - 1].text_layout && layout === out[i - 2].text_layout) {
      out[i].text_layout = style.layoutCycle.find((l) => l !== layout) ?? 'center_bold';
    }
  }

  // La regla de no repetir 3 layouts puede devolver texto a un clip: la de la estancia prevalece.
  for (let i = 1; i < out.length; i++) if (sameRoomText(out, i)) out[i].text_layout = 'clean_no_text';
  // Y la de no encadenar planos limpios prevalece sobre todas: es la última.
  breakCleanRuns(out);

  // Anti-monotonía: un plano limpio justo después del hook no puede durar más de 3 s (90 fotogramas).
  const afterHook = out[1];
  if (afterHook?.text_layout === 'clean_no_text' && afterHook.end_sec - afterHook.start_sec > CLEAN_AFTER_HOOK_MAX) {
    afterHook.end_sec = Math.round((afterHook.start_sec + CLEAN_AFTER_HOOK_MAX) * 100) / 100;
  }

  // En el editor (keepText) el texto de un plano limpio se conserva para poder volver a mostrarlo; las
  // plantillas no pintan texto en "clean_no_text", así que no cambia el render.
  if (!options.keepText) {
    for (const clip of out) {
      if (clip.text_layout === 'clean_no_text') {
        clip.caption = '';
        clip.subtitle_detail = '';
      }
    }
  }

  return {
    visual_style: style.id,
    hook_variant: isHookVariant(art.hook_variant) ? art.hook_variant : 'full_centered',
    music_mood: isMusicMood(art.music_mood) ? art.music_mood : style.defaultMood,
    clips: out,
  };
}

/**
 * Dirección de arte de un plan editado a mano (fase 3): se respeta el orden, los tiempos, los layouts y
 * los textos de la persona. Solo se asegura que los valores sean válidos para la familia elegida (una
 * transición de otra familia pasa a la de esta) y que el primer clip entre en corte.
 */
export function manualArtDirection(art: ArtDirection, clips: ArtClip[]): SanitizedArt {
  const style = getStyle(art.visual_style);
  return {
    visual_style: style.id,
    hook_variant: isHookVariant(art.hook_variant) ? art.hook_variant : 'full_centered',
    music_mood: isMusicMood(art.music_mood) ? art.music_mood : style.defaultMood,
    clips: clips.map((clip, i) => ({
      start_sec: clip.start_sec,
      end_sec: clip.end_sec,
      caption: clip.caption ?? '',
      importance: clip.importance === 'hero' ? 'hero' : 'standard',
      block: (clip.block ?? '').trim(),
      room: (clip.room ?? '').trim(),
      room_type: (clip.room_type ?? '').trim(),
      continuous_shot: clip.continuous_shot === true,
      ends_on_turn: false,
      subtitle_detail: (clip.subtitle_detail ?? '').trim(),
      transition_in: sanitizeTransition(style, clip.transition_in, i),
      text_layout: isTextLayout(clip.text_layout) ? clip.text_layout : 'lower_third_left',
      text_animation: isTextAnimation(clip.text_animation) ? clip.text_animation : style.defaultAnimation,
    })),
  };
}

function normalizeBlock(block: string): string {
  return block
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Texto del catálogo para el prompt, generado desde la misma fuente que usa el render. */
export function describeStylesForPrompt(): string {
  return VISUAL_STYLES.map((id) => {
    const s = STYLES[id];
    const limit = s.maxAnimatedTransitions !== undefined ? ` Como máximo ${s.maxAnimatedTransitions} transiciones animadas en todo el reel, nunca dos seguidas; el resto "cut".` : '';
    return (
      `- "${id}": ${s.brief} Duración por clip ${s.clipDuration.min}–${s.clipDuration.max} s ` +
      `(${Math.round(s.clipDuration.min * 30)}–${Math.round(s.clipDuration.max * 30)} fotogramas; el hook hasta ${s.clipDuration.hookMax} s). ` +
      `Transiciones permitidas: ${s.transitions.map((t) => `"${t}"`).join(', ')}.${limit}`
    );
  }).join('\n');
}
