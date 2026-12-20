import type { PlanVideoClip } from '../schemas/reel-plan.js';
import type { StyleSpec } from '../styles.js';
import { MAX_CLIPS, MAX_TOTAL_SEC } from '../timeline.js';
import { fold, limitWords } from './text.js';

/** Constantes editoriales deterministas preservadas de v1. */
export const VIDEO_RULES = {
  tailGuardSec: 0.75,
  turnTrimSec: 0.4,
  maxOverlapSec: 0.3,
  minClipSec: 1.5,
  mergeGapSec: 1.2,
  jumpCutGapSec: 3,
  sameRoomMaxSec: 5.5,
  sameRoomWindowSec: 8,
  mainRoomShare: 0.3,
  coverToleranceSec: 1,
} as const;

const ROOM_CAPS: Partial<Record<PlanVideoClip['roomType'], number>> = {
  living: 2,
  kitchen: 1,
  bathroom: 1,
};

export interface VideoClipDraft extends PlanVideoClip {
  endsOnTurn: boolean;
}

export interface InventoryAt {
  item: string;
  atSec: number;
  hero: boolean;
}

export interface VideoClipContext {
  durationSec: number;
  style: StyleSpec;
  inventory: readonly InventoryAt[];
}

const dur = (c: { startSec: number; endSec: number }) => c.endSec - c.startSec;
const round2 = (n: number) => Math.round(n * 100) / 100;

function maxFor(clip: PlanVideoClip, index: number, style: StyleSpec): number {
  if (index === 0) return Math.min(style.hookMaxSec, style.clipDuration.max);
  if (clip.importance === 'standard' && style.secondaryMaxSec !== null) {
    return Math.min(style.secondaryMaxSec, style.clipDuration.max);
  }
  return style.clipDuration.max;
}

/**
 * Recorta `c` para que no se solape más de `maxOverlapSec` con NINGÚN clip ya aceptado
 * (no solo el anterior: la IA puede reordenar y repetir un tramo). Conserva el lado más largo;
 * devuelve false si no queda un tramo útil. Muta `c`.
 */
function clearOverlaps(c: PlanVideoClip, accepted: readonly PlanVideoClip[]): boolean {
  const { maxOverlapSec: tol, minClipSec } = VIDEO_RULES;
  for (let changed = true, guard = 0; changed && guard < 50; guard++) {
    changed = false;
    for (const a of accepted) {
      const overlap = Math.min(c.endSec, a.endSec) - Math.max(c.startSec, a.startSec);
      if (overlap <= tol + 1e-9) continue;
      const leftEnd = Math.min(c.endSec, round2(a.startSec + tol));
      const rightStart = Math.max(c.startSec, round2(a.endSec - tol));
      const left = leftEnd - c.startSec;
      const right = c.endSec - rightStart;
      if (Math.max(left, right) < minClipSec) return false;
      if (right >= left) c.startSec = rightStart;
      else c.endSec = leftEnd;
      changed = true;
    }
  }
  return dur(c) >= minClipSec;
}

function roomKey(c: PlanVideoClip): string {
  return `${c.roomType}:${fold(c.room)}`;
}

/** Recorta un exceso de clips eliminando primero los `standard` desde el final (nunca el hook). */
function dropFromEnd(clips: PlanVideoClip[], shouldDrop: (c: PlanVideoClip) => boolean): void {
  for (const pass of ['standard', 'hero'] as const) {
    for (let i = clips.length - 1; i > 0; i--) {
      const c = clips[i]!;
      if (c.importance === pass && shouldDrop(c)) clips.splice(i, 1);
    }
  }
}

function fallbackClips(
  ctx: VideoClipContext,
  template: PlanVideoClip | undefined,
): PlanVideoClip[] {
  const { durationSec, style } = ctx;
  const mid = (style.clipDuration.min + style.clipDuration.max) / 2;
  const usable = durationSec * 0.9;
  const n = Math.max(1, Math.min(6, Math.floor(usable / mid)));
  const len = Math.min(mid, usable / n);
  const offset = durationSec * 0.05;
  const step = usable / n;
  return Array.from({ length: n }, (_, i) => ({
    kind: 'video' as const,
    startSec: round2(offset + i * step),
    endSec: round2(offset + i * step + len),
    importance: i === 0 ? ('hero' as const) : ('standard' as const),
    room: template?.room ?? 'inmueble',
    roomType: template?.roomType ?? 'other',
    transitionIn: 'cut' as const,
    textLayout: style.layoutCycle[i % style.layoutCycle.length]!,
    textAnimation: style.defaultAnimation,
    title: '',
    subtitle: '',
  }));
}

/**
 * Saneamiento determinista de la línea de tiempo de un vídeo bruto.
 * Mantiene el orden narrativo propuesto por la IA (el clip 0 es el hook).
 */
export function sanitizeVideoClips(
  drafts: readonly VideoClipDraft[],
  ctx: VideoClipContext,
): { clips: PlanVideoClip[]; warnings: string[] } {
  const { durationSec, style } = ctx;
  const warnings: string[] = [];
  const R = VIDEO_RULES;

  // 1. Rango, giros y duración por estilo.
  let clips: PlanVideoClip[] = [];
  drafts.forEach((d, i) => {
    let start = Math.max(0, Math.min(d.startSec, d.endSec));
    let end = Math.min(durationSec, Math.max(d.startSec, d.endSec));
    if (start >= durationSec - R.tailGuardSec) {
      warnings.push(`clip ${i}: descartado por empezar al final del bruto`);
      return;
    }
    if (d.endsOnTurn) {
      end -= R.turnTrimSec;
      if (end - start < style.clipDuration.min) start = Math.max(0, end - style.clipDuration.min);
    }
    const max = maxFor(d, clips.length, style);
    if (end - start > max) end = start + max;
    if (end - start < style.clipDuration.min)
      end = Math.min(durationSec, start + style.clipDuration.min);
    if (end - start < R.minClipSec) {
      warnings.push(`clip ${i}: descartado por durar menos de ${R.minClipSec} s`);
      return;
    }
    const { endsOnTurn: _e, ...clip } = d;
    clips.push({ ...clip, startSec: round2(start), endSec: round2(end) });
  });

  // 2. Fusiones de huecos mínimos y jump cuts en la misma estancia.
  const merged: PlanVideoClip[] = [];
  for (const c of clips) {
    const prev = merged[merged.length - 1];
    if (prev && merged.length > 1 && roomKey(prev) === roomKey(c)) {
      const gap = c.startSec - prev.endSec;
      if (
        gap >= 0 &&
        gap <= R.mergeGapSec &&
        c.endSec - prev.startSec <= maxFor(prev, merged.length - 1, style)
      ) {
        prev.endSec = c.endSec;
        if (c.importance === 'hero') prev.importance = 'hero';
        continue;
      }
      if (gap >= 0 && gap < R.jumpCutGapSec && c.importance !== 'hero') {
        warnings.push(`clip "${c.room}" ${c.startSec}s: jump cut eliminado`);
        continue;
      }
    }
    const at = c.startSec;
    if (!clearOverlaps(c, merged)) {
      warnings.push(`clip "${c.room}" ${at}s: descartado por repetir un tramo ya usado`);
      continue;
    }
    merged.push(c);
  }
  clips = merged;

  // 3. Topes por tipo de estancia (salón 2, cocina 1, baño 1, resto 1 por estancia distinta).
  const counts = new Map<string, number>();
  clips = clips.filter((c, i) => {
    if (i === 0 || c.roomType === 'exterior') return true;
    const cap = ROOM_CAPS[c.roomType];
    const key = cap === undefined ? roomKey(c) : c.roomType;
    const limit = cap ?? 1;
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    if (n > limit) {
      warnings.push(`clip "${c.room}": supera el tope de ${limit} para ${c.roomType}`);
      return false;
    }
    return true;
  });

  // 4. Anti-monotonía: rachas en la misma estancia ≤ 5,5 s.
  for (let i = 1; i < clips.length; i++) {
    const prev = clips[i - 1]!;
    const c = clips[i]!;
    if (roomKey(prev) !== roomKey(c) || Math.abs(c.startSec - prev.endSec) > R.sameRoomWindowSec)
      continue;
    const allowed = R.sameRoomMaxSec - dur(prev);
    if (allowed < R.minClipSec) {
      clips.splice(i--, 1);
      warnings.push(`clip "${c.room}": racha en la misma estancia > ${R.sameRoomMaxSec} s`);
    } else if (dur(c) > allowed) {
      c.endSec = round2(c.startSec + allowed);
    }
  }

  // 5. Salón-comedor ≤ 30 % del metraje.
  const total = () => clips.reduce((a, c) => a + dur(c), 0);
  const living = () => clips.filter((c) => c.roomType === 'living').reduce((a, c) => a + dur(c), 0);
  for (let i = clips.length - 1; i > 0 && living() > total() * R.mainRoomShare; i--) {
    const c = clips[i]!;
    if (c.roomType === 'living' && clips.filter((x) => x.roomType === 'living').length > 1) {
      clips.splice(i, 1);
      warnings.push(`clip "${c.room}": salón por encima del ${R.mainRoomShare * 100} %`);
    }
  }

  // 6. Rescate de atractivos `hero` del inventario omitidos.
  for (const inv of ctx.inventory) {
    if (!inv.hero) continue;
    const covered = clips.some(
      (c) =>
        inv.atSec >= c.startSec - R.coverToleranceSec &&
        inv.atSec <= c.endSec + R.coverToleranceSec,
    );
    if (covered || inv.atSec >= durationSec - R.tailGuardSec) continue;
    const len = style.clipDuration.min;
    const start = round2(Math.max(0, Math.min(inv.atSec - len / 2, durationSec - len)));
    const rescued: PlanVideoClip = {
      kind: 'video',
      startSec: start,
      endSec: round2(Math.min(durationSec, start + len)),
      importance: 'hero',
      room: limitWords(inv.item, 4).slice(0, 40),
      roomType: 'other',
      transitionIn: style.defaultTransition,
      textLayout: style.layoutCycle[clips.length % style.layoutCycle.length]!,
      textAnimation: style.defaultAnimation,
      title: limitWords(inv.item, 5).slice(0, 60),
      subtitle: '',
    };
    let at = clips.length;
    let best = Number.POSITIVE_INFINITY;
    clips.forEach((c, i) => {
      const d = inv.atSec - c.endSec;
      if (i > 0 && d >= 0 && d < best) {
        best = d;
        at = i + 1;
      }
    });
    clips.splice(at, 0, rescued);
    warnings.push(`rescatado atractivo hero "${inv.item}" en ${inv.atSec}s`);
  }

  // 7. Tope de clips y de duración total.
  if (clips.length > MAX_CLIPS) {
    let excess = clips.length - MAX_CLIPS;
    dropFromEnd(clips, () => excess-- > 0);
    warnings.push(`recortado a ${MAX_CLIPS} clips`);
  }
  while (total() > MAX_TOTAL_SEC && clips.length > 1) {
    const last = clips[clips.length - 1]!;
    const over = total() - MAX_TOTAL_SEC;
    if (dur(last) - over >= style.clipDuration.min) {
      last.endSec = round2(last.endSec - over);
    } else {
      const idx = clips.findLastIndex((c, i) => i > 0 && c.importance === 'standard');
      clips.splice(idx > 0 ? idx : clips.length - 1, 1);
    }
  }

  // 8. Fallback uniforme.
  const minClips = durationSec < 8 ? 1 : 3;
  if (clips.length < minClips) {
    warnings.push(`plan insuficiente (${clips.length} clips): reparto uniforme`);
    clips = fallbackClips(ctx, clips[0]);
  }
  return { clips, warnings };
}
