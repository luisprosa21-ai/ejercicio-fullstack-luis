import type { PlanClip } from '../schemas/reel-plan.js';
import type { StyleSpec } from '../styles.js';
import type { TextLayout } from '../vocab.js';

const CLEAN: TextLayout = 'clean_no_text';
export const CLEAN_AFTER_HOOK_MAX_SEC = 3;

function cleanTarget(n: number): { min: number; max: number } {
  if (n < 7) return { min: 1, max: 2 };
  if (n < 10) return { min: 2, max: 2 };
  return { min: 2, max: 3 };
}

function clipSeconds(c: PlanClip): number {
  return c.kind === 'video' ? c.endSec - c.startSec : c.durationSec;
}

function withSeconds<C extends PlanClip>(c: C, sec: number): C {
  return c.kind === 'video'
    ? { ...c, endSec: Math.round((c.startSec + sec) * 100) / 100 }
    : { ...c, durationSec: sec };
}

function nextLayout(style: StyleSpec, avoid: readonly TextLayout[], seed: number): TextLayout {
  for (let k = 0; k < style.layoutCycle.length; k++) {
    const l = style.layoutCycle[(seed + k) % style.layoutCycle.length]!;
    if (!avoid.includes(l)) return l;
  }
  return style.layoutCycle[0]!;
}

/**
 * Dirección de arte determinista por estilo. Nunca borra textos del plan:
 * un clip `clean_no_text` conserva title/subtitle y Remotion no los pinta.
 */
export function applyArtDirection<C extends PlanClip>(
  input: readonly C[],
  style: StyleSpec,
): { clips: C[]; warnings: string[] } {
  const warnings: string[] = [];
  const clips = input.map((c) => ({ ...c }));
  if (clips.length === 0) return { clips, warnings };

  // Transiciones permitidas, primera en corte, tope de animadas y nunca dos seguidas.
  let animated = 0;
  clips.forEach((c, i) => {
    if (i === 0) {
      c.transitionIn = 'cut';
      return;
    }
    if (!style.transitions.includes(c.transitionIn)) c.transitionIn = style.defaultTransition;
    if (c.transitionIn === 'cut' || style.maxAnimatedTransitions === null) return;
    const prevAnimated = clips[i - 1]!.transitionIn !== 'cut' && i > 1;
    if (animated >= style.maxAnimatedTransitions || prevAnimated) c.transitionIn = 'cut';
    else animated++;
  });

  // Hook: nunca limpio; layout fijo si el estilo lo exige (warm_minimal).
  const hook = clips[0]!;
  if (style.hookLayout) hook.textLayout = style.hookLayout;
  else if (hook.textLayout === CLEAN) hook.textLayout = style.layoutCycle[0]!;

  // Equilibrio de planos limpios.
  const { min, max } = cleanTarget(clips.length);
  let cleanIdx = clips.flatMap((c, i) => (i > 0 && c.textLayout === CLEAN ? [i] : []));
  for (const i of cleanIdx.slice(max).reverse()) {
    clips[i]!.textLayout = nextLayout(style, [], i);
  }
  cleanIdx = cleanIdx.slice(0, max);
  const candidates = clips
    .map((c, i) => ({ c, i }))
    .filter(({ c, i }) => i > 0 && c.textLayout !== CLEAN)
    .sort(
      (a, b) => Number(b.c.importance === 'hero') - Number(a.c.importance === 'hero') || b.i - a.i,
    );
  for (const { c, i } of candidates) {
    if (cleanIdx.length >= min) break;
    const neighbours = [clips[i - 1], clips[i + 1]];
    if (neighbours.some((n) => n?.textLayout === CLEAN)) continue;
    c.textLayout = CLEAN;
    cleanIdx.push(i);
  }
  if (!clips.some((c) => c.textLayout === CLEAN && c.importance === 'hero')) {
    const heroText = clips.findIndex((c, i) => i > 0 && c.importance === 'hero');
    if (heroText > 0 && cleanIdx.length > 0) {
      clips[cleanIdx[0]!]!.textLayout = nextLayout(style, [], cleanIdx[0]!);
      clips[heroText]!.textLayout = CLEAN;
    }
  }

  // Sin dos limpios seguidos ni tres layouts iguales seguidos.
  for (let i = 1; i < clips.length; i++) {
    const prev = clips[i - 1]!;
    const c = clips[i]!;
    if (c.textLayout === CLEAN && prev.textLayout === CLEAN) {
      c.textLayout = nextLayout(style, [CLEAN], i);
    }
    const prev2 = clips[i - 2];
    if (prev2 && prev2.textLayout === prev.textLayout && prev.textLayout === c.textLayout) {
      c.textLayout = nextLayout(style, [c.textLayout, CLEAN], i);
    }
  }

  // Plano limpio inmediatamente después del hook ≤ 3 s.
  const second = clips[1];
  if (second && second.textLayout === CLEAN && clipSeconds(second) > CLEAN_AFTER_HOOK_MAX_SEC) {
    clips[1] = withSeconds(second, CLEAN_AFTER_HOOK_MAX_SEC);
    warnings.push('plano limpio tras el hook acortado a 3 s');
  }
  return { clips, warnings };
}
