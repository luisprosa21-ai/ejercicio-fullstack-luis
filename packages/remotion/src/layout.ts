import type { HookVariant, KenBurns } from '@reels/core';
import { FPS, HOOK_ENTER_FRAMES } from '@reels/core';

export interface FitOptions {
  base: number;
  min: number;
  /** Ancho medio de un carácter en em para la fuente (calibrado por plantilla). */
  charEm: number;
  maxWidth: number;
}

/**
 * Parte un titular en ≤ 2 líneas equilibradas por palabras y reduce el cuerpo
 * hasta que la línea más larga cabe (preservado de v1: nunca una 3.ª línea).
 */
export function fitTwoLines(text: string, o: FitOptions): { lines: string[]; fontSize: number } {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { lines: [], fontSize: o.base };
  let lines = [words.join(' ')];
  if (words.length > 1 && lines[0]!.length * o.charEm * o.base > o.maxWidth) {
    let best = { split: 1, diff: Number.POSITIVE_INFINITY };
    for (let i = 1; i < words.length; i++) {
      const diff = Math.abs(words.slice(0, i).join(' ').length - words.slice(i).join(' ').length);
      if (diff < best.diff) best = { split: i, diff };
    }
    lines = [words.slice(0, best.split).join(' '), words.slice(best.split).join(' ')];
  }
  const longest = Math.max(...lines.map((l) => l.length));
  const fitted = Math.floor(o.maxWidth / (longest * o.charEm));
  return { lines, fontSize: Math.max(o.min, Math.min(o.base, fitted)) };
}

export interface HookTiming {
  /** Frames de espera antes de mostrar el texto del hook. */
  textDelay: number;
  /** Frames de punch-in (zoom 1.12 → 1) al inicio del hook. */
  punchIn: number;
  /** Frames que dura la entrada del texto (scroll-stop). */
  enter: number;
}

/** `hookVariant` gobierna solo el timing; el layout lo decide `clips[0].layout`. */
export function hookTiming(variant: HookVariant): HookTiming {
  switch (variant) {
    case 'clean_reveal_side':
      return { textDelay: Math.round(0.5 * FPS), punchIn: 0, enter: HOOK_ENTER_FRAMES };
    case 'quick_flash':
      return {
        textDelay: Math.round(0.3 * FPS),
        punchIn: Math.round(0.3 * FPS),
        enter: HOOK_ENTER_FRAMES,
      };
    case 'full_centered':
      return { textDelay: 0, punchIn: 0, enter: HOOK_ENTER_FRAMES };
  }
}

export interface KenBurnsFrame {
  scale: number;
  /** Desplazamiento en % del lado correspondiente. */
  x: number;
  y: number;
}

/** Movimiento Ken Burns para una foto según el progreso 0..1 del clip. */
export function kenBurnsAt(kind: KenBurns, progress: number, zoomTo: number): KenBurnsFrame {
  const p = Math.min(1, Math.max(0, progress));
  const ease = p * p * (3 - 2 * p);
  const extra = Math.max(0.06, (zoomTo - 1) * 3);
  const pan = 4;
  switch (kind) {
    case 'zoom_in':
      return { scale: 1 + extra * ease, x: 0, y: 0 };
    case 'zoom_out':
      return { scale: 1 + extra * (1 - ease), x: 0, y: 0 };
    case 'pan_left':
      return { scale: 1 + extra, x: pan * (1 - 2 * ease), y: 0 };
    case 'pan_right':
      return { scale: 1 + extra, x: -pan * (1 - 2 * ease), y: 0 };
    case 'pan_up':
      return { scale: 1 + extra, x: 0, y: pan * (1 - 2 * ease) };
  }
}

/** Volumen de la música: fade-in 0,5 s y fade-out 1,2 s que llega a 0 en el último frame. */
export function musicVolume(frame: number, totalFrames: number, base = 0.9): number {
  const fadeIn = 0.5 * FPS;
  const fadeOut = 1.2 * FPS;
  const inV = Math.min(1, frame / fadeIn);
  const outV = Math.min(1, Math.max(0, (totalFrames - 1 - frame) / fadeOut));
  return base * Math.min(inV, outV);
}

/** Tamaño del CTA: base 48 px, reduce hasta 30 px por encima de 28 caracteres. */
export function ctaFontSize(cta: string): number {
  if (cta.length <= 28) return 48;
  return Math.max(30, Math.round(48 - (cta.length - 28) * 1.5));
}
