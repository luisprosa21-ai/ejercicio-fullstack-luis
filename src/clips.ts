/**
 * Validador determinista de clips: lo que devuelva gpt-5.4 (o el modo demo) se convierte aquí en una
 * lista de intervalos sin solapes relevantes, con la duración que marca su importancia y que cubre
 * todos los atractivos del inventario. Funciones puras: se prueban sin FFmpeg.
 */

import {
  PER_ROOM_CAP,
  MAIN_ROOM_MAX_SHARE,
  ROOM_TYPE_CAPS,
  briefingAllows,
  isMinorRoom,
  roomKey,
  roomTypeOf,
  heroServiceException,
  serviceAreaOf,
} from './rooms';

export { normalizeRoom } from './rooms';

export type Importance = 'hero' | 'standard';

export const IMPORTANCE_DURATION: Record<Importance, { min: number; max: number }> = {
  hero: { min: 3.5, max: 5.0 },
  standard: { min: 2.0, max: 3.0 },
};

/** Clip 1 (hook): el plano más impactante, corto y directo. */
export const HOOK_DURATION = { min: 2.0, max: 3.0 };
/** Plano secuencia que enlaza estancias contiguas en un mismo movimiento de cámara. */
export const CONTINUOUS_MAX_SEC = 6.5;
/** Fusión de clips consecutivos y cronológicos separados por un hueco pequeño (evita jump cuts). */
export const MERGE = { maxGapSec: 1.2, maxSpanSec: 7.0 };

/**
 * Duración total: el máximo se impone; el mínimo es solo orientativo y NUNCA se rellena. Un reel de 16–20 s
 * con 5–6 clips excelentes es mejor que uno largo con planos de servicio.
 */
export const TOTAL_DURATION = { min: 16, max: 38 };
/** Separación mínima en el vídeo original entre dos clips seguidos de la misma estancia (anti-jump-cut). */
export const JUMP_CUT_MIN_GAP_SEC = 3;
/** Máximo acumulado en una misma estancia en clips consecutivos (165 fotogramas a 30 fps). */
export const SAME_ROOM_MAX_SEC = 5.5;
/**
 * La anti-monotonía solo se aplica a clips consecutivos de la misma estancia que están cerca en el vídeo
 * original (el mismo recorrido). Dos ángulos separados más de 8 s se ven como planos distintos.
 */
export const SAME_ROOM_NEAR_SEC = 8;
/** Recorte del final de un clip que acaba en un giro brusco de cámara hacia puerta o pared. */
export const TURN_TRIM_SEC = 0.4;
export const MAX_OVERLAP_SEC = 0.3;
export const MIN_CLIP_SEC = 1.5;
export const MAX_CLIPS = 12;

export interface ClipLike {
  start_sec: number;
  end_sec: number;
  caption: string;
  importance?: Importance | string;
  /** Bloque comercial (Zona social, Exterior, Cocina, Zona privada...). */
  block?: string;
  /** Estancia concreta; limita el tiempo acumulado en la misma estancia en clips seguidos. */
  room?: string;
  /** Tipo de estancia (living, kitchen, bedroom, bathroom, exterior, other): topes en todo el reel. */
  room_type?: string;
  continuous_shot?: boolean;
  /** El plano termina con un giro brusco de cámara (hacia puerta/pared): se recortan sus últimos 0.4 s. */
  ends_on_turn?: boolean;
  /** Solo se leen para no encadenar planos limpios repetidos; el layout lo decide la dirección de arte. */
  text_layout?: string;
  subtitle_detail?: string;
}

/** Límites estrictos de duración por estilo visual (segundos). Si se pasan, sustituyen a importancia/plano secuencia. */
export interface DurationLimits {
  min: number;
  max: number;
  hookMax: number;
  /** Máximo para estancias secundarias (segundo dormitorio, despacho, vestidor, baño). Sin valor: "max". */
  secondaryMax?: number;
}

/** Máximo de un clip que no es el hook: el de su estancia si es secundaria y el estilo lo limita. */
function clipMax(clip: ClipLike, limits: DurationLimits): number {
  return limits.secondaryMax !== undefined && isMinorRoom(clip.room, clip.room_type) ? Math.min(limits.max, limits.secondaryMax) : limits.max;
}

export interface InventoryItem {
  item: string;
  timestamp_sec: number;
  hero: boolean;
}

export interface CoverageReport {
  item: string;
  timestamp_sec: number;
  /** omitted: atractivo secundario sin clip; no se rescata para no rellenar con planos mediocres. */
  status: 'covered' | 'added' | 'missing' | 'omitted';
}

export function importanceOf(clip: { importance?: unknown }): Importance {
  return clip.importance === 'hero' ? 'hero' : 'standard';
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const len = (c: { start_sec: number; end_sec: number }) => c.end_sec - c.start_sec;
const overlap = (a: ClipLike, b: ClipLike) => Math.min(a.end_sec, b.end_sec) - Math.max(a.start_sec, b.start_sec);

/** Rango de duración de un clip: límites del estilo si los hay; si no, hook, plano secuencia o importancia. */
function rangeFor(clip: ClipLike, isHook: boolean, limits?: DurationLimits): { min: number; max: number } {
  if (limits) {
    if (isHook) return { min: Math.max(limits.min, HOOK_DURATION.min), max: limits.hookMax };
    const max = clipMax(clip, limits);
    return { min: Math.min(limits.min, max), max };
  }
  if (isHook) return HOOK_DURATION;
  const base = IMPORTANCE_DURATION[importanceOf(clip)];
  return clip.continuous_shot ? { min: base.min, max: Math.max(base.max, CONTINUOUS_MAX_SEC) } : base;
}

/**
 * Ajusta la duración a su rango, desplazando el inicio si choca con el final del vídeo. Un clip que
 * acaba en giro se alarga hacia atrás (nunca hacia el giro) y se recorta por delante si sobra.
 */
function fitLength<T extends ClipLike>(clip: T, duration: number, isHook = false, limits?: DurationLimits): T {
  const range = rangeFor(clip, isHook, limits);
  let { start_sec: start, end_sec: end } = clip;
  const target = Math.min(Math.max(end - start, range.min), range.max);
  if (clip.ends_on_turn) {
    start = Math.max(0, end - target);
    end = start + target;
    return { ...clip, start_sec: round2(start), end_sec: round2(Math.min(end, duration)) };
  }
  end = start + target;
  if (end > duration) {
    end = duration;
    start = Math.max(0, end - target);
  }
  return { ...clip, start_sec: round2(start), end_sec: round2(end) };
}

/**
 * Recorta `candidate` para que no se solape más de 0.3 s con ningún clip aceptado.
 * Devuelve null si tras recortar queda por debajo de 1.5 s (o repite el mismo intervalo).
 */
function trimAgainst<T extends ClipLike>(candidate: T, accepted: ClipLike[]): T | null {
  let clip = { ...candidate };
  for (let pass = 0; pass < accepted.length + 1; pass++) {
    const clash = accepted.find((a) => overlap(a, clip) > MAX_OVERLAP_SEC);
    if (!clash) break;
    const startsBefore = clip.start_sec < clash.start_sec;
    clip = startsBefore
      ? { ...clip, end_sec: round2(clash.start_sec + MAX_OVERLAP_SEC) }
      : { ...clip, start_sec: round2(clash.end_sec - MAX_OVERLAP_SEC) };
    if (len(clip) < MIN_CLIP_SEC) return null;
  }
  if (accepted.some((a) => overlap(a, clip) > MAX_OVERLAP_SEC)) return null;
  return len(clip) >= MIN_CLIP_SEC ? clip : null;
}

function covers(clip: ClipLike, t: number): boolean {
  return t >= clip.start_sec && t <= clip.end_sec;
}

export interface SanitizeOptions {
  inventory?: InventoryItem[];
  /** Plantilla para clips añadidos por cobertura de inventario. */
  makeClip?: (item: InventoryItem) => Partial<ClipLike>;
  /** Límites del estilo visual (styles.ts → clipDuration). */
  durations?: DurationLimits;
}

export interface SanitizeResult<T extends ClipLike> {
  clips: T[];
  coverage: CoverageReport[];
  totalSec: number;
}

export function sanitizeClips<T extends ClipLike>(input: T[], duration: number, options: SanitizeOptions = {}): SanitizeResult<T> {
  const accepted: T[] = [];
  const limits = options.durations;
  const maxSpan = limits ? Math.min(MERGE.maxSpanSec, limits.max) : MERGE.maxSpanSec;

  // 1) Normalizar, recortar giros finales, ajustar duración (estilo o importancia) y eliminar solapes > 0.3 s.
  for (const raw of input) {
    let start = Number(raw.start_sec);
    let end = Number(raw.end_sec);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (end < start) [start, end] = [end, start];
    if (start >= duration - MIN_CLIP_SEC / 2) continue; // apunta fuera del vídeo: mejor descartar que repetir el final
    start = Math.min(Math.max(0, start), duration);
    end = Math.min(Math.max(0, end), duration);
    if (raw.ends_on_turn && end - start > TURN_TRIM_SEC + MIN_CLIP_SEC / 2) end -= TURN_TRIM_SEC;
    const fitted = fitLength({ ...raw, importance: importanceOf(raw), start_sec: start, end_sec: end }, duration, accepted.length === 0, limits);
    const trimmed = trimAgainst(fitted, accepted);
    // Se admiten más clips de los finales: los topes por estancia liberan huecos antes de recortar a MAX_CLIPS.
    if (trimmed && accepted.length < MAX_CLIPS * 2) accepted.push(trimmed);
  }

  // 1b) Fusión: clips consecutivos y cronológicos con hueco ≤ 1.2 s se unen si el resultado dura ≤ 7 s.
  //     Un salto tan pequeño dentro del mismo recorrido se percibe como un corte brusco (jump cut).
  //     El hook (clip 1) no se fusiona: debe seguir siendo corto.
  for (let i = 1; i < accepted.length - 1; ) {
    const cur = accepted[i];
    const next = accepted[i + 1];
    const gap = next.start_sec - cur.end_sec;
    const span = next.end_sec - cur.start_sec;
    if (gap >= -MAX_OVERLAP_SEC && gap <= MERGE.maxGapSec && span <= spanLimit(cur, next, maxSpan, limits)) {
      accepted[i] = {
        ...cur,
        end_sec: round2(next.end_sec),
        importance: importanceOf(cur) === 'hero' || importanceOf(next) === 'hero' ? 'hero' : 'standard',
        continuous_shot: true,
        caption: cur.caption || next.caption,
        block: cur.block || next.block,
        room: cur.room || next.room,
        ends_on_turn: next.ends_on_turn,
      };
      accepted.splice(i + 1, 1);
    } else {
      i++;
    }
  }

  // 1c) Anti-jump-cut: dos clips seguidos de la misma estancia a menos de 3 s en el vídeo original se
  //     funden (si son cronológicos y caben en el máximo del estilo) o se descarta el peor de los dos.
  const inventoryTimes = (options.inventory ?? []).map((v) => Number(v.timestamp_sec)).filter(Number.isFinite);
  removeJumpCuts(accepted, maxSpan, inventoryTimes, limits);

  // 1d) Tope por tipo de estancia en todo el reel (room_type): salón-comedor 2; cocina y baño 1; cada
  //     dormitorio y cada estancia "other" 1. Se conserva el hook, el que cubre inventario, el hero y el primero.
  capRooms(accepted, inventoryTimes);

  // 1e) Nunca dos planos limpios seguidos de la misma estancia sin copy: se descarta uno.
  dropRepeatedCleanShots(accepted, inventoryTimes);

  // 1f) Como mucho MAX_CLIPS, en el orden del plan (después de los topes, para no perder clips válidos).
  if (accepted.length > MAX_CLIPS) accepted.splice(MAX_CLIPS);

  // 2) Cobertura del inventario: cada atractivo debe aparecer en algún clip.
  const coverage: CoverageReport[] = [];
  for (const item of options.inventory ?? []) {
    const t = Number(item.timestamp_sec);
    if (!Number.isFinite(t) || t < 0 || t > duration) continue;
    if (accepted.some((c) => covers(c, t))) {
      coverage.push({ item: item.item, timestamp_sec: t, status: 'covered' });
      continue;
    }
    // Solo se rescatan los atractivos principales: rescatar todo el inventario convertía la lista en una
    // cuota y metía planos mediocres. Los secundarios sin clip quedan como "omitted".
    if (!item.hero) {
      coverage.push({ item: item.item, timestamp_sec: t, status: 'omitted' });
      continue;
    }
    const importance: Importance = item.hero ? 'hero' : 'standard';
    const target = limits ? (limits.min + limits.max) / 2 : IMPORTANCE_DURATION[importance].min + 0.5;
    const draft = fitLength(
      { caption: '', ...options.makeClip?.(item), importance, start_sec: Math.max(0, t - target / 2), end_sec: t + target / 2 } as unknown as T,
      duration,
      false,
      limits,
    );
    const added = trimAgainst(draft, accepted);
    if (added && covers(added, t)) {
      const at = insertionIndex(accepted, t, importance);
      // Se une al bloque junto al que se inserta (mismo tramo del recorrido): transición de corte, sin saltos.
      // Justo tras el hook hereda el bloque del primer tramo comercial, no el del hook.
      const host = at > 1 ? accepted[at - 1] : accepted[at];
      accepted.splice(at, 0, { ...added, block: host?.block ?? added.block });
      coverage.push({ item: item.item, timestamp_sec: t, status: 'added' });
    } else {
      coverage.push({ item: item.item, timestamp_sec: t, status: 'missing' });
    }
  }

  // 3) Duración total ≤ 38 s: primero se acortan los standard, luego los hero, y por último se
  //    descartan clips standard que no cubran ningún atractivo del inventario.
  const protectedTimes = coverage.filter((c) => c.status !== 'missing').map((c) => c.timestamp_sec);
  const total = () => accepted.reduce((s, c) => s + len(c), 0);
  for (const importance of ['standard', 'hero'] as const) {
    const floor = limits?.min ?? IMPORTANCE_DURATION[importance].min;
    for (let i = accepted.length - 1; i >= 0 && total() > TOTAL_DURATION.max; i--) {
      const c = accepted[i];
      if (importanceOf(c) !== importance) continue;
      const excess = total() - TOTAL_DURATION.max;
      const shrink = Math.min(excess, len(c) - floor);
      if (shrink > 0) {
        // Se recorta por el lado que no contiene un atractivo protegido.
        const keepsEnd = protectedTimes.some((t) => covers(c, t) && t > c.start_sec + len(c) / 2);
        accepted[i] = keepsEnd ? { ...c, start_sec: round2(c.start_sec + shrink) } : { ...c, end_sec: round2(c.end_sec - shrink) };
      }
    }
  }
  for (let i = accepted.length - 1; i > 0 && total() > TOTAL_DURATION.max; i--) {
    const c = accepted[i];
    if (importanceOf(c) === 'standard' && !protectedTimes.some((t) => covers(c, t))) accepted.splice(i, 1);
  }

  // 3b) Anti-monotonía: como mucho 5,5 s (165 fotogramas) seguidos en la misma estancia cuando los clips
  //     están a menos de 8 s en el vídeo original. Se acortan los clips del tramo (sin bajar del mínimo del
  //     estilo) y, si no basta, se descartan los que no protegen un atractivo del inventario. El salón-comedor
  //     queda fuera: lo limita el 30 % del metraje (3c).
  limitSameRoom(accepted, limits?.min ?? MIN_CLIP_SEC, protectedTimes);

  // 3c) El salón-comedor no supera el 30 % del metraje: se acortan sus clips y, si no basta, se
  //     descarta el segundo (salvo que proteja un atractivo).
  limitMainRoomShare(accepted, limits?.min ?? MIN_CLIP_SEC, protectedTimes);

  // 3d) Red de seguridad del tope de estancias secundarias (75 fotogramas en warm y urban): ningún paso
  //     anterior las alarga, pero una fusión o un rescate futuros no deben poder saltárselo.
  if (limits?.secondaryMax !== undefined) {
    for (let i = 1; i < accepted.length; i++) {
      const c = accepted[i];
      const excess = len(c) - clipMax(c, limits);
      if (excess <= 0.005) continue;
      const keepsEnd = protectedTimes.some((t) => covers(c, t) && t > c.start_sec + len(c) / 2) || c.ends_on_turn;
      accepted[i] = keepsEnd ? { ...c, start_sec: round2(c.start_sec + excess) } : { ...c, end_sec: round2(c.end_sec - excess) };
    }
  }

  // 4) Red de seguridad: con menos de 3 clips válidos se reparte el vídeo uniformemente.
  const clips = accepted.length >= 3 || (duration < 8 && accepted.length >= 1) ? accepted : fallbackClips(input, duration, limits);
  return { clips, coverage, totalSec: round2(clips.reduce((s, c) => s + len(c), 0)) };
}

/** Distancia en el vídeo original entre dos intervalos (0 si se solapan). */
function distance(a: ClipLike, b: ClipLike): number {
  return Math.max(0, b.start_sec - a.end_sec, a.start_sec - b.end_sec);
}

/** Prioridad para conservar un clip cuando hay que elegir: cubre inventario > hero > orden del plan. */
function keepScore(c: ClipLike, inventoryTimes: number[]): number {
  return (inventoryTimes.some((t) => covers(c, t)) ? 2 : 0) + (importanceOf(c) === 'hero' ? 1 : 0);
}

/** Duración máxima de la fusión de dos clips: si alguno es de una estancia secundaria, su tope. */
function spanLimit(a: ClipLike, b: ClipLike, maxSpan: number, limits?: DurationLimits): number {
  if (!limits) return maxSpan;
  return Math.min(maxSpan, clipMax(a, limits), clipMax(b, limits));
}

function removeJumpCuts(clips: ClipLike[], maxSpan: number, inventoryTimes: number[], limits?: DurationLimits): void {
  for (let i = 0; i < clips.length - 1; ) {
    const cur = clips[i];
    const next = clips[i + 1];
    const room = roomKey(cur.room);
    if (!room || room !== roomKey(next.room) || distance(cur, next) >= JUMP_CUT_MIN_GAP_SEC) {
      i++;
      continue;
    }
    const chronological = next.start_sec >= cur.end_sec - MAX_OVERLAP_SEC;
    if (i > 0 && chronological && next.end_sec - cur.start_sec <= spanLimit(cur, next, maxSpan, limits)) {
      clips[i] = {
        ...cur,
        end_sec: round2(next.end_sec),
        importance: importanceOf(cur) === 'hero' || importanceOf(next) === 'hero' ? 'hero' : 'standard',
        continuous_shot: true,
        caption: cur.caption || next.caption,
        ends_on_turn: next.ends_on_turn,
      };
      clips.splice(i + 1, 1);
    } else if (i > 0 && keepScore(next, inventoryTimes) > keepScore(cur, inventoryTimes)) {
      // El segundo es mejor (cubre un atractivo o es hero): se queda él. El hook nunca se descarta.
      clips.splice(i, 1);
    } else {
      clips.splice(i + 1, 1);
    }
  }
}

/**
 * Tope por tipo de estancia en TODO el reel (room_type, o deducido de "room"): salón-comedor 2; cocina y
 * baño 1 por tipo; dormitorios y "other" 1 por estancia; exterior sin tope. Al pasarse se conserva el
 * hook, luego el clip que cubre un atractivo del inventario (si no, el rescate lo volvería a añadir),
 * luego el "hero" y, a igualdad, el que va antes en la narración. El resto se descarta.
 */
function capRooms(clips: ClipLike[], inventoryTimes: number[]): void {
  const groups = new Map<string, { cap: number; indices: number[] }>();
  clips.forEach((c, i) => {
    const type = roomTypeOf(c);
    if (!type || type === 'exterior') return;
    // Dormitorios y "other" (vestidor, bodega, despacho...) cuentan por estancia; el resto, por tipo.
    const perRoom = type === 'bedroom' || type === 'other';
    const key = perRoom ? `${type}:${roomKey(c.room)}` : type;
    const cap = perRoom ? PER_ROOM_CAP : ROOM_TYPE_CAPS[type];
    const group = groups.get(key) ?? { cap, indices: [] };
    group.indices.push(i);
    groups.set(key, group);
  });
  const drop = new Set<number>();
  for (const { cap, indices } of groups.values()) {
    if (indices.length <= cap) continue;
    const ranked = [...indices].sort((a, b) =>
      a === 0 ? -1 : b === 0 ? 1 : keepScore(clips[b], inventoryTimes) - keepScore(clips[a], inventoryTimes) || a - b,
    );
    ranked.slice(cap).forEach((i) => drop.add(i));
  }
  for (let i = clips.length - 1; i >= 0; i--) if (drop.has(i)) clips.splice(i, 1);
}

const hasCopy = (c: ClipLike) => Boolean(c.caption?.trim() || c.subtitle_detail?.trim());
const isCleanClip = (c: ClipLike) => c.text_layout === 'clean_no_text';

/** Misma estancia: mismo "room" normalizado; sin nombre, mismo room_type (salvo exterior/other, demasiado amplios). */
function sameRoom(a: ClipLike, b: ClipLike): boolean {
  const ka = roomKey(a.room);
  const kb = roomKey(b.room);
  if (ka && kb) return ka === kb;
  const ta = roomTypeOf(a);
  return ta !== null && ta !== 'exterior' && ta !== 'other' && ta === roomTypeOf(b);
}

/**
 * Dos "clean_no_text" seguidos de la MISMA estancia y ambos sin copy: sobra uno. Se descarta el segundo,
 * salvo que solo él cubra un atractivo del inventario (entonces cae el primero). Los demás casos de
 * planos limpios seguidos los resuelve la dirección de arte devolviendo texto a uno de ellos.
 */
function dropRepeatedCleanShots(clips: ClipLike[], inventoryTimes: number[]): void {
  for (let i = 1; i < clips.length; ) {
    const prev = clips[i - 1];
    const cur = clips[i];
    if (isCleanClip(prev) && isCleanClip(cur) && !hasCopy(prev) && !hasCopy(cur) && sameRoom(prev, cur)) {
      const curOnly = inventoryTimes.some((t) => covers(cur, t)) && !inventoryTimes.some((t) => covers(prev, t));
      clips.splice(curOnly && i - 1 > 0 ? i - 1 : i, 1);
    } else {
      i++;
    }
  }
}

function limitMainRoomShare(clips: ClipLike[], floor: number, protectedTimes: number[]): void {
  const mainIdx = () => clips.map((_, i) => i).filter((i) => roomTypeOf(clips[i]) === 'living');
  const sum = (idx: number[]) => idx.reduce((s, i) => s + len(clips[i]), 0);
  // main ≤ 30 % de (main + resto)  ⇔  main ≤ resto · 0.3 / 0.7
  const excess = () => {
    const main = sum(mainIdx());
    const rest = clips.reduce((s, c) => s + len(c), 0) - main;
    return main - rest * (MAIN_ROOM_MAX_SHARE / (1 - MAIN_ROOM_MAX_SHARE));
  };
  for (const i of [...mainIdx()].reverse()) {
    const over = excess();
    if (over <= 0.01) return;
    const c = clips[i];
    const shrink = Math.min(over, len(c) - floor);
    if (shrink <= 0) continue;
    const keepsEnd = protectedTimes.some((t) => covers(c, t) && t > c.start_sec + len(c) / 2) || c.ends_on_turn;
    clips[i] = keepsEnd ? { ...c, start_sec: round2(c.start_sec + shrink) } : { ...c, end_sec: round2(c.end_sec - shrink) };
  }
  const idx = mainIdx();
  if (excess() > 0.01 && idx.length > 1) {
    const victim = [...idx].reverse().find((i) => i > 0 && !protectedTimes.some((t) => covers(clips[i], t)));
    if (victim !== undefined) clips.splice(victim, 1);
  }
}

function limitSameRoom(clips: ClipLike[], floor: number, protectedTimes: number[]): void {
  for (let i = 1; i < clips.length; ) {
    const room = roomKey(clips[i].room);
    // El salón-comedor no entra: ya lo limita limitMainRoomShare (30 % del metraje).
    const applies = room && room !== 'salon-comedor' && roomTypeOf(clips[i]) !== 'living';
    let j = i;
    while (applies && j + 1 < clips.length && roomKey(clips[j + 1].room) === room && distance(clips[j], clips[j + 1]) < SAME_ROOM_NEAR_SEC) j++;
    if (j > i) {
      const run = () => clips.slice(i, j + 1).reduce((s, c) => s + len(c), 0);
      for (let k = j; k >= i && run() > SAME_ROOM_MAX_SEC + 0.01; k--) {
        const shrink = Math.min(run() - SAME_ROOM_MAX_SEC, len(clips[k]) - floor);
        if (shrink > 0) {
          const c = clips[k];
          const keepsEnd = protectedTimes.some((t) => covers(c, t) && t > c.start_sec + len(c) / 2) || c.ends_on_turn;
          clips[k] = keepsEnd ? { ...c, start_sec: round2(c.start_sec + shrink) } : { ...c, end_sec: round2(c.end_sec - shrink) };
        }
      }
      for (let k = j; k > i && run() > SAME_ROOM_MAX_SEC + 0.01; k--) {
        if (!protectedTimes.some((t) => covers(clips[k], t))) {
          clips.splice(k, 1);
          j--;
        }
      }
    }
    i = j + 1;
  }
}

/**
 * Punto de inserción de un atractivo rescatado sin romper un bloque contiguo: al final del tramo de
 * clips del mismo bloque que el clip cronológicamente más cercano. Sin bloques (planes antiguos):
 * hero justo después del hook y el resto antes del cierre.
 */
function insertionIndex(clips: ClipLike[], t: number, importance: Importance): number {
  const hasBlocks = clips.some((c) => c.block);
  if (!hasBlocks) return importance === 'hero' ? Math.min(1, clips.length) : clips.length;
  // El hook es un extracto suelto, no un bloque: se busca el bloque comercial más cercano en el tiempo.
  if (clips.length <= 1) return clips.length;
  let nearest = 1;
  let best = Infinity;
  clips.forEach((c, i) => {
    if (i === 0) return;
    const d = t < c.start_sec ? c.start_sec - t : t > c.end_sec ? t - c.end_sec : 0;
    if (d < best) [best, nearest] = [d, i];
  });
  let end = nearest;
  while (end + 1 < clips.length && clips[end + 1].block && clips[end + 1].block === clips[nearest].block) end++;
  return end + 1;
}

function fallbackClips<T extends ClipLike>(original: T[], duration: number, limits?: DurationLimits): T[] {
  const pattern: Importance[] = ['hero', 'standard', 'standard', 'hero', 'standard', 'standard', 'hero', 'standard'];
  const target = 3;
  const count = Math.max(1, Math.min(pattern.length, Math.floor(duration / target)));
  const slot = duration / count;
  return Array.from({ length: count }, (_, i) => {
    const importance = pattern[i];
    const range = limits ?? IMPORTANCE_DURATION[importance];
    const l = Math.min(slot, range.max, Math.max(range.min, slot * 0.8));
    const start = i * slot + (slot - l) / 2;
    return { ...(original[i] ?? { caption: '' }), importance, start_sec: round2(start), end_sec: round2(start + l) } as T;
  });
}

/** Fotogramas a analizar: 1 cada 1.5 s (centrado en su ventana) con techo de 40 repartidos uniformemente. */
export function frameTimestamps(duration: number, intervalSec = 1.5, maxFrames = 40): number[] {
  const natural = Math.floor(duration / intervalSec);
  if (natural <= 0) return [round2(duration / 2)];
  if (natural <= maxFrames) return Array.from({ length: natural }, (_, i) => round2(i * intervalSec + intervalSec / 2));
  return Array.from({ length: maxFrames }, (_, i) => round2((duration * (i + 0.5)) / maxFrames));
}

/**
 * QUALITY GATE determinista (se aplica al normalizar el plan, donde se conoce la nota del cliente):
 * descarta los clips cuya estancia es una zona de servicio o de transición (rellano, portal, galería,
 * lavadero, pasillo, cuarto técnico, garaje, trastero...) y quita esas zonas del inventario para que
 * el validador no las rescate. Se conservan si la nota las pide expresamente o, en el caso de una
 * galería acristalada o un patio interior, si la IA los marca como "hero".
 */
export function rejectServiceAreas<C extends { room?: string; importance?: string }, I extends { item: string; hero?: boolean }>(
  clips: C[],
  inventory: I[],
  briefing?: string,
): { clips: C[]; inventory: I[]; rejected: string[] } {
  const rejected: string[] = [];
  const keep = (text: string | undefined, hero: boolean) => {
    const area = serviceAreaOf(text);
    if (!area || briefingAllows(text, briefing) || heroServiceException(text, hero)) return true;
    rejected.push(text ?? area);
    return false;
  };
  return {
    clips: clips.filter((c) => keep(c.room, c.importance === 'hero')),
    inventory: inventory.filter((v) => keep(v.item, v.hero === true)),
    rejected,
  };
}
