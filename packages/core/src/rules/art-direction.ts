import type { PlanClip } from '../schemas/reel-plan.js';
import type { StyleSpec } from '../styles.js';
import { TRANSITIONS, type TextLayout } from '../vocab.js';

const CLEAN: TextLayout = 'clean_no_text';

/**
 * Guardarraíles de contrato sobre la dirección de arte de la IA. Solo corrige lo que
 * Remotion no puede o no debe pintar; el resto de decisiones editoriales (planos limpios,
 * alternancia de layouts, transiciones) se respetan tal como las propone Gemini.
 * Nunca borra textos: un clip `clean_no_text` conserva title/subtitle.
 */
export function applyArtDirection<C extends PlanClip>(
  input: readonly C[],
  style: StyleSpec,
): { clips: C[]; warnings: string[] } {
  const warnings: string[] = [];
  const clips = input.map((c) => ({ ...c }));
  if (clips.length === 0) return { clips, warnings };

  clips.forEach((c, i) => {
    if (!TRANSITIONS.includes(c.transitionIn)) {
      warnings.push(`clip ${i}: transición "${String(c.transitionIn)}" no soportada`);
      c.transitionIn = style.defaultTransition;
    }
  });

  // Hook: entra en corte y siempre lleva texto (es el gancho del reel).
  const hook = clips[0]!;
  hook.transitionIn = 'cut';
  if (hook.textLayout === CLEAN) {
    hook.textLayout = style.layoutCycle.find((l) => l !== CLEAN) ?? 'center_bold';
    warnings.push('el hook no puede ser clean_no_text');
  }
  return { clips, warnings };
}
