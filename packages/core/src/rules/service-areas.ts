import { fold } from './text.js';

/** Quality Gate: zonas de servicio que no venden (preservado de v1). */
const SERVICE_TERMS = [
  'rellano',
  'portal',
  'galeria',
  'lavadero',
  'pasillo',
  'cuarto tecnico',
  'cuarto de contadores',
  'cuarto de basuras',
  'garaje',
  'trastero',
  'escalera comunitaria',
] as const;

const HERO_EXCEPTIONS = ['galeria acristalada', 'patio interior'] as const;

export function serviceTerm(label: string): string | null {
  const f = fold(label);
  return SERVICE_TERMS.find((t) => f.includes(t)) ?? null;
}

/** true si la etiqueta debe rechazarse por ser zona de servicio. */
export function isRejectedServiceArea(label: string, hero: boolean, note: string): boolean {
  const term = serviceTerm(label);
  if (term === null) return false;
  if (fold(note).includes(term)) return false;
  if (hero && HERO_EXCEPTIONS.some((e) => fold(label).includes(e))) return false;
  return true;
}
