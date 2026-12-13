import { sanitizeClips, type CoverageReport } from './clips';
import { getStyle, manualArtDirection, sanitizeArtDirection, type SanitizedArt } from './styles';
import type { RenderPlan } from './video.service';

/**
 * Edición del plan antes del render (fase 3), común a los dos motores y al editor:
 * - auto: las reglas editoriales de siempre (duraciones por estilo, topes por estancia, planos limpios...).
 *   Es lo que hace /api/process y lo que ve el editor al abrirse, así que la vista previa coincide con
 *   el render automático.
 * - manual: el plan editado por una persona (/api/render). Se respeta tal cual; solo se garantizan
 *   valores válidos (layouts, transiciones de la familia, primer clip en corte). Los límites de seguridad
 *   (tiempos dentro del bruto, duración total) los valida el servidor antes de llegar aquí.
 */

export const MANUAL_LIMITS = {
  /** Duración mínima de un clip editado a mano. */
  minClipSec: 1,
  /** Duración total máxima del reel editado (protege a Remotion de renders interminables). */
  maxTotalSec: 60,
  maxClips: 20,
} as const;

export interface EditedPlan {
  art: SanitizedArt;
  coverage: CoverageReport[];
}

export function editPlan(plan: RenderPlan, sourceDuration: number, manual = false, keepText = false): EditedPlan {
  if (manual) {
    const art = manualArtDirection(plan, plan.clips);
    // Sin rescates: lo que una persona quitó no vuelve. Solo se informa de qué atractivos quedan fuera.
    const coverage: CoverageReport[] = (plan.value_inventory ?? []).map((v) => ({
      item: v.item,
      timestamp_sec: Number(v.timestamp_sec),
      status: art.clips.some((c) => c.start_sec <= Number(v.timestamp_sec) && Number(v.timestamp_sec) <= c.end_sec) ? 'covered' : 'omitted',
    }));
    return { art, coverage };
  }
  const style = getStyle(plan.visual_style);
  const validated = sanitizeClips(plan.clips, sourceDuration, { inventory: plan.value_inventory, durations: style.clipDuration });
  return { art: sanitizeArtDirection(plan, validated.clips, { keepText }), coverage: validated.coverage };
}
