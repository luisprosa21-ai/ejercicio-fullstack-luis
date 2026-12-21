/** Formato de salida único de v2 (Remotion). */
export const FPS = 30;
export const WIDTH = 1080;
export const HEIGHT = 1920;
export const END_CARD_FRAMES = 90;
export const HOOK_ENTER_FRAMES = 11;
/**
 * Barandillas técnicas anchas, iguales para todos los estilos. No son criterio editorial:
 * la pasada 1 decide cuántos clips y cuánto dura cada uno según el ritmo de cada plano;
 * esto solo evita clips minúsculos o eternos y reels desproporcionados.
 */
export const MAX_CLIPS = 12;
export const MAX_TOTAL_SEC = 38;
export const CLIP_MIN_SEC = 1.2;
export const CLIP_MAX_SEC = 7;
export const HOOK_MAX_SEC = 4;

/** Safe zones Reels/TikTok en 1080×1920 (preservadas de v1). */
export const SAFE = { top: 250, bottom: 480, left: 80, right: 150 } as const;
export const LOWER_THIRD = { bottom: 490, right: 150 } as const;
export const LOGO_BOX = { top: 150, left: 80, maxWidth: 260, maxHeight: 96 } as const;
export const TOP_BADGE = { top: 360, right: 150, left: 200 } as const;
export const CENTER_MAX_WIDTH = 840;

export function secToFrames(sec: number): number {
  return Math.max(1, Math.round(sec * FPS));
}

/**
 * Frames de una transición entre dos clips: entero y acotado a floor(shortest/3)
 * para que cada segmento conserve tramo propio (regla de v1).
 */
export function transitionFrames(
  requested: number,
  prevFrames: number,
  nextFrames: number,
): number {
  const cap = Math.floor(Math.min(prevFrames, nextFrames) / 3);
  return Math.max(0, Math.min(Math.round(requested), cap));
}

export interface TimelineClip {
  durationInFrames: number;
  /** Frames de transición con el clip anterior (0 = corte). */
  transitionInFrames: number;
}

/** Duración total: suma de clips − solapes + end card (con su propia transición). */
export function totalFrames(clips: readonly TimelineClip[], endTransitionFrames: number): number {
  const body = clips.reduce(
    (acc, c, i) => acc + c.durationInFrames - (i === 0 ? 0 : c.transitionInFrames),
    0,
  );
  return body + END_CARD_FRAMES - endTransitionFrames;
}
