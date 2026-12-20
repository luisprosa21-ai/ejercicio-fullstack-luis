import type { PlanPhotoClip } from '../schemas/reel-plan.js';
import type { StyleSpec } from '../styles.js';
import { MAX_CLIPS, MAX_TOTAL_SEC } from '../timeline.js';
import { KEN_BURNS } from '../vocab.js';
import { limitWords } from './text.js';

export interface InventoryPhoto {
  item: string;
  photoIndex: number;
  hero: boolean;
}

export interface PhotoClipContext {
  photoCount: number;
  style: StyleSpec;
  inventory: readonly InventoryPhoto[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function clampDuration(sec: number, index: number, style: StyleSpec): number {
  const max =
    index === 0 ? Math.min(style.hookMaxSec, style.clipDuration.max) : style.clipDuration.max;
  return round2(Math.min(max, Math.max(style.clipDuration.min, sec)));
}

function blankClip(photoIndex: number, i: number, style: StyleSpec): PlanPhotoClip {
  return {
    kind: 'photo',
    photoIndex,
    durationSec: clampDuration((style.clipDuration.min + style.clipDuration.max) / 2, i, style),
    kenBurns: KEN_BURNS[i % KEN_BURNS.length]!,
    importance: i === 0 ? 'hero' : 'standard',
    room: 'inmueble',
    roomType: 'other',
    transitionIn: i === 0 ? 'cut' : style.defaultTransition,
    textLayout: style.layoutCycle[i % style.layoutCycle.length]!,
    textAnimation: style.defaultAnimation,
    title: '',
    subtitle: '',
  };
}

/** Saneamiento determinista del plan sobre un lote de fotos (Ken Burns en Remotion). */
export function sanitizePhotoClips(
  drafts: readonly PlanPhotoClip[],
  ctx: PhotoClipContext,
): { clips: PlanPhotoClip[]; warnings: string[] } {
  const { photoCount, style } = ctx;
  const warnings: string[] = [];
  const used = new Set<number>();
  let clips: PlanPhotoClip[] = [];

  for (const d of drafts) {
    if (d.photoIndex < 0 || d.photoIndex >= photoCount) {
      warnings.push(`foto ${d.photoIndex}: índice inexistente, descartada`);
      continue;
    }
    if (used.has(d.photoIndex)) {
      warnings.push(`foto ${d.photoIndex}: repetida, descartada`);
      continue;
    }
    used.add(d.photoIndex);
    clips.push({ ...d, durationSec: clampDuration(d.durationSec, clips.length, style) });
  }

  // Rescate de fotos hero no usadas.
  for (const inv of ctx.inventory) {
    if (!inv.hero || used.has(inv.photoIndex) || inv.photoIndex >= photoCount) continue;
    used.add(inv.photoIndex);
    const rescued = blankClip(inv.photoIndex, clips.length, style);
    clips.push({ ...rescued, importance: 'hero', title: limitWords(inv.item, 5).slice(0, 60) });
    warnings.push(`rescatada foto hero ${inv.photoIndex} ("${inv.item}")`);
  }

  // Fallback: todas las fotos en orden.
  if (clips.length < Math.min(3, photoCount)) {
    warnings.push(`plan insuficiente (${clips.length} clips): se usan las fotos en orden`);
    clips = Array.from({ length: Math.min(photoCount, MAX_CLIPS) }, (_, i) =>
      blankClip(i, i, style),
    );
  }

  clips = clips.slice(0, MAX_CLIPS);
  const total = () => clips.reduce((a, c) => a + c.durationSec, 0);
  while (total() > MAX_TOTAL_SEC && clips.length > 1) {
    const idx = clips.findLastIndex((c, i) => i > 0 && c.importance === 'standard');
    clips.splice(idx > 0 ? idx : clips.length - 1, 1);
  }

  // Ken Burns: nunca el mismo movimiento dos veces seguidas.
  for (let i = 1; i < clips.length; i++) {
    const prev = clips[i - 1]!;
    const c = clips[i]!;
    if (c.kenBurns === prev.kenBurns) {
      const next = KEN_BURNS[(KEN_BURNS.indexOf(c.kenBurns) + 1) % KEN_BURNS.length]!;
      clips[i] = { ...c, kenBurns: next };
    }
  }
  return { clips, warnings };
}
