import { fold } from './text.js';

/**
 * Quality Gate: solo zonas puramente técnicas o comunes sin valor visual. Garajes privados,
 * accesos, pasillos o galerías se dejan al criterio de la IA (prompt de vídeo).
 */
const SERVICE_TERMS = [
  'cuarto tecnico',
  'cuarto de contadores',
  'cuarto de basuras',
  'rellano',
  'escalera comunitaria',
] as const;

export function serviceTerm(label: string): string | null {
  const f = fold(label);
  return SERVICE_TERMS.find((t) => f.includes(t)) ?? null;
}

/** true si la etiqueta debe rechazarse. Un clip `hero` de la IA nunca se veta. */
export function isRejectedServiceArea(label: string, hero: boolean, note: string): boolean {
  if (hero) return false;
  const term = serviceTerm(label);
  if (term === null) return false;
  return !fold(note).includes(term);
}
