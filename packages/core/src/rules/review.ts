import { reelPlanSchema, type PlanClip, type ReelPlan } from '../schemas/reel-plan.js';
import type { ReviewClipView, ReviewResult, ReviewView } from '../schemas/review.js';
import { STYLES } from '../styles.js';
import { applyArtDirection } from './art-direction.js';
import { COPY_LIMITS, cleanLabel, dedupeSubtitle, type CopyContext } from './copy.js';
import { resolveHookVariant } from './normalize-plan.js';
import { limitWords, truncate } from './text.js';
import { VIDEO_RULES, roomKey } from './video-clips.js';

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

function clipSec(c: PlanClip): number {
  return c.kind === 'video' ? c.endSec - c.startSec : c.durationSec;
}

function withSec<C extends PlanClip>(c: C, sec: number): C {
  return c.kind === 'video'
    ? { ...c, endSec: round2(c.startSec + sec) }
    : { ...c, durationSec: round2(sec) };
}

/** Rótulo visible de un clip: el hook pinta `hookTitle`; los planos limpios no pintan nada. */
function visibleTitle(plan: ReelPlan, i: number): string {
  const c = plan.clips[i]!;
  if (c.textLayout === 'clean_no_text') return '';
  return i === 0 ? plan.hookTitle : c.title;
}

export interface ReviewProjectionExtras {
  /** Atractivos `hero` del inventario de la pasada 1 (la revisión no ve imágenes). */
  heroItems?: readonly string[];
}

/**
 * Proyección ultracompacta del ReelPlan para la revisión: solo lo necesario para juzgar
 * hook, retención, proporción y copy. Sin tiempos absolutos, rutas, transiciones ni layouts.
 */
export function projectPlanForReview(
  plan: ReelPlan,
  extras: ReviewProjectionExtras = {},
): ReviewView {
  const p = plan.property;
  const property: ReviewView['property'] = {};
  if (p.propertyType !== undefined) property.propertyType = p.propertyType;
  if (p.areaM2 !== undefined) property.areaM2 = p.areaM2;
  if (p.rooms !== undefined) property.rooms = p.rooms;
  if (p.bathrooms !== undefined) property.bathrooms = p.bathrooms;
  const clips = plan.clips.map((c, i): ReviewClipView => {
    const title = visibleTitle(plan, i);
    const view: ReviewClipView = {
      i,
      room: c.room,
      dur: round1(clipSec(c)),
      hero: c.importance === 'hero',
      text: title.length > 0,
    };
    if (title) view.title = title;
    if (title && c.subtitle) view.subtitle = c.subtitle;
    return view;
  });
  return {
    style: plan.visualStyle,
    property,
    highlights: plan.visualHighlights,
    heroItems: [...(extras.heroItems ?? [])],
    clips,
  };
}

export interface ReviewApplyContext {
  note?: string | undefined;
  heroItems?: readonly string[];
}

export interface ReviewApplyResult {
  plan: ReelPlan;
  /** Parches aplicados, en lenguaje legible (también van a `plan.warnings`). */
  applied: string[];
  /** Parches descartados y su motivo (también van a `plan.warnings`). */
  warnings: string[];
}

/**
 * Aplica de forma determinista los parches de la revisión. Todos los índices se refieren al
 * orden que vio el modelo. Orden de aplicación: editCopy → trim → reorder. Cualquier parche
 * que viole un guardarraíl se descarta con aviso; si el resultado final no valida, se
 * devuelve el plan original.
 */
export function applyReviewPatches(
  plan: ReelPlan,
  review: ReviewResult,
  ctx: ReviewApplyContext = {},
): ReviewApplyResult {
  const applied: string[] = [];
  const warnings: string[] = [];
  const patches = review.patches ?? [];
  if (patches.length === 0) return { plan, applied, warnings };

  const n = plan.clips.length;
  const style = STYLES[plan.visualStyle];
  const note = ctx.note ?? '';
  const evidence = [
    note,
    ...plan.visualHighlights,
    ...(ctx.heroItems ?? []),
    ...plan.clips.map((c) => c.room),
  ].join(' \n ');
  const copyCtx: CopyContext = { facts: plan.property, evidence, note };
  const validIndex = (i: number | undefined): i is number =>
    i !== undefined && Number.isInteger(i) && i >= 0 && i < n;

  let clips = plan.clips.map((c) => ({ ...c }));
  // Rótulo visible por índice original (el del hook es `hookTitle`).
  const titles = plan.clips.map((_, i) => visibleTitle(plan, i));
  const subtitles = plan.clips.map((c) => c.subtitle);

  // 1) editCopy: mismos filtros que la pasada 1 (precio, cifras, evidencia, clichés, longitud).
  for (const p of patches.filter((x) => x.op === 'editCopy')) {
    if (!validIndex(p.index) || (p.title === undefined && p.subtitle === undefined)) {
      warnings.push('revisión: editCopy descartado (índice o texto inválido)');
      continue;
    }
    const i = p.index;
    const t = p.title === undefined ? null : cleanLabel(p.title, COPY_LIMITS.titleWords, copyCtx);
    const s =
      p.subtitle === undefined ? null : cleanLabel(p.subtitle, COPY_LIMITS.subtitleWords, copyCtx);
    const reason = t?.reason ?? s?.reason ?? (t && !t.text ? 'title vacío' : null);
    if (reason) {
      warnings.push(`revisión: editCopy del clip ${i} descartado (${reason})`);
      continue;
    }
    if (t) titles[i] = truncate(t.text, 60);
    if (s) subtitles[i] = truncate(dedupeSubtitle(titles[i]!, s.text), 40);
    applied.push(
      `revisión: copy del clip ${i} → "${titles[i]}"${subtitles[i] ? ` / "${subtitles[i]}"` : ''}`,
    );
  }

  // 2) trim: solo recorta (nunca alarga) y nunca por debajo del mínimo técnico.
  for (const p of patches.filter((x) => x.op === 'trim')) {
    const max = p.maxDurationSec;
    if (!validIndex(p.index) || max === undefined) {
      warnings.push('revisión: trim descartado (índice o duración inválidos)');
      continue;
    }
    const current = clipSec(clips[p.index]!);
    if (max >= current - 0.05 || max < VIDEO_RULES.minClipSec) {
      warnings.push(
        `revisión: trim del clip ${p.index} descartado (${max} s no recorta ${round1(current)} s o baja de ${VIDEO_RULES.minClipSec} s)`,
      );
      continue;
    }
    clips[p.index] = withSec(clips[p.index]!, max);
    applied.push(`revisión: clip ${p.index} recortado de ${round1(current)} s a ${round2(max)} s`);
  }

  // 3) reorder: permutación completa; el nuevo hook necesita rótulo y adyacencias válidas.
  let order = clips.map((_, i) => i);
  const reorders = patches.filter((x) => x.op === 'reorder');
  if (reorders.length > 1) warnings.push('revisión: solo se aplica el primer reorder');
  const r = reorders[0];
  if (r) {
    const proposed = r.order ?? [];
    const isPermutation =
      proposed.length === n &&
      new Set(proposed).size === n &&
      proposed.every((i) => Number.isInteger(i) && i >= 0 && i < n);
    const reject = (why: string) => warnings.push(`revisión: reorder descartado (${why})`);
    if (!isPermutation) reject('no es una permutación completa');
    else if (proposed.every((v, i) => v === i)) {
      // Mismo orden: nada que hacer.
    } else if (!titles[proposed[0]!]) {
      reject(`el nuevo hook (clip ${proposed[0]}) no tiene rótulo y no hay editCopy válido`);
    } else {
      const next = proposed.map((i) => clips[i]!);
      const bad = adjacencyProblem(next);
      if (bad) reject(bad);
      else {
        order = proposed;
        clips = next;
        applied.push(`revisión: nuevo orden ${proposed.join(',')}`);
      }
    }
  }

  // Textos por posición final; el hook toma su rótulo (≤ 4 palabras) como `hookTitle`.
  const hookOrig = order[0]!;
  const hookTitle = truncate(limitWords(titles[hookOrig]!, COPY_LIMITS.hookWords), 60);
  clips = clips.map((c, pos) => {
    const orig = order[pos]!;
    const title = pos === 0 && orig === 0 ? c.title : titles[orig] || c.title;
    return { ...c, title: truncate(title, 60), subtitle: subtitles[orig]! };
  });

  // Guardarraíles del hook tras cualquier cambio: corte, con texto, tope de duración, variante.
  const art = applyArtDirection(clips, style);
  clips = art.clips;
  const hookMax = Math.min(style.hookMaxSec, style.clipDuration.max);
  if (clipSec(clips[0]!) > hookMax + 1e-9) {
    clips[0] = withSec(clips[0]!, hookMax);
    applied.push(`revisión: hook recortado a ${hookMax} s`);
  }
  const hookVariant = resolveHookVariant(plan.hookVariant, clips[0]);
  if (hookVariant !== plan.hookVariant) {
    warnings.push(
      `revisión: hookVariant ${plan.hookVariant} → ${hookVariant} por duración del hook`,
    );
  }

  const next: ReelPlan = {
    ...plan,
    hookTitle: hookTitle || plan.hookTitle,
    hookVariant,
    clips,
    warnings: [...plan.warnings, ...applied, ...warnings, ...art.warnings],
  };
  const valid = reelPlanSchema.safeParse(next);
  if (!valid.success) {
    const why = 'revisión: parches descartados (el plan resultante no valida)';
    return { plan: { ...plan, warnings: [...plan.warnings, why] }, applied: [], warnings: [why] };
  }
  return { plan: valid.data, applied, warnings: [...warnings, ...art.warnings] };
}

/** Reglas del saneamiento que un reorder no puede romper (rachas y jump cuts en vídeo). */
function adjacencyProblem(clips: readonly PlanClip[]): string | null {
  for (let i = 1; i < clips.length; i++) {
    const a = clips[i - 1]!;
    const b = clips[i]!;
    if (roomKey(a) !== roomKey(b)) continue;
    if (clipSec(a) + clipSec(b) > VIDEO_RULES.sameRoomMaxSec) {
      return `racha en "${b.room}" > ${VIDEO_RULES.sameRoomMaxSec} s`;
    }
    if (a.kind === 'video' && b.kind === 'video') {
      const gap = b.startSec - a.endSec;
      if (gap >= 0 && gap < VIDEO_RULES.jumpCutGapSec) return `jump cut en "${b.room}"`;
    }
  }
  return null;
}
