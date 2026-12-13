import type { ReelProps, TemplateId } from './types';

export const FPS = 30;
export const WIDTH = 1080;
export const HEIGHT = 1920;
export const END_CARD_FRAMES = 90;

/** Duración de las transiciones de cada plantilla (fotogramas). */
export const TRANSITION_FRAMES: Record<TemplateId, number> = {
  editorial_luxury: 12,
  urban_dynamic: 8,
  // warm: fundido corto (8–10 fotogramas), nunca wipe.
  warm_minimal: 9,
};

/** Cómo entra la end card: urban corta en seco (la tarjeta ya entra animada); el resto, fundido. */
export const END_TRANSITION: Record<TemplateId, 'cut' | 'fade'> = {
  editorial_luxury: 'fade',
  urban_dynamic: 'cut',
  warm_minimal: 'fade',
};

/**
 * Safe Zones de Reels/TikTok en 1080x1920: arriba queda la cabecera de la app, abajo la descripción
 * y los controles, y a la derecha la columna de botones. Ningún texto se coloca fuera de este marco.
 */
export const SAFE = { top: 250, bottom: 480, left: 80, right: 150 };

/** Lower third: nunca a menos de 260 px del borde inferior ni de 140 px del derecho (aquí, con margen). */
export const LOWER_THIRD = { bottom: Math.max(260, SAFE.bottom + 10), right: Math.max(140, SAFE.right) };

/** Fotogramas de transición reales: nunca más de 1/3 del clip más corto implicado. */
export function transitionFrames(props: ReelProps, incomingIndex: number): number {
  const base = TRANSITION_FRAMES[props.visualStyle];
  const prev = props.clips[incomingIndex - 1];
  const next = incomingIndex < props.clips.length ? props.clips[incomingIndex] : null;
  if (!prev) return 0;
  if (next && next.transitionIn === 'cut') return 0;
  if (!next && END_TRANSITION[props.visualStyle] === 'cut') return 0;
  const shortest = Math.min(prev.durationInFrames, next ? next.durationInFrames : END_CARD_FRAMES);
  return Math.max(0, Math.min(base, Math.floor(shortest / 3)));
}

/**
 * Misma cuenta que TransitionSeries: suma de secuencias menos los solapes de las transiciones.
 * Se usa en calculateMetadata y en el backend, así que nunca divergen.
 */
export function computeDurationInFrames(props: ReelProps): number {
  const clipFrames = props.clips.reduce((sum, c) => sum + c.durationInFrames, 0);
  let overlaps = 0;
  for (let i = 1; i <= props.clips.length; i++) overlaps += transitionFrames(props, i);
  return Math.max(1, clipFrames + END_CARD_FRAMES - overlaps);
}

export function endCardStart(props: ReelProps): number {
  return computeDurationInFrames(props) - END_CARD_FRAMES;
}

/** Fotograma en el que empieza cada clip (con los solapes de las transiciones). Lo usa el visor del editor. */
export function clipStartFrames(props: ReelProps): number[] {
  const starts: number[] = [];
  let at = 0;
  props.clips.forEach((clip, i) => {
    at -= transitionFrames(props, i);
    starts.push(Math.max(0, at));
    at += clip.durationInFrames;
  });
  return starts;
}
