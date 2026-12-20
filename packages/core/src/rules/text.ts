/** Utilidades de texto compartidas por las reglas deterministas. */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

export function words(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

const DANGLING = new Set([
  'de',
  'del',
  'la',
  'el',
  'los',
  'las',
  'y',
  'e',
  'o',
  'en',
  'con',
  'a',
  'al',
  'por',
  'para',
  'un',
  'una',
  'su',
  'sus',
  'tu',
  'tus',
  'que',
  'sin',
  'sobre',
  'entre',
  'hacia',
]);

/** Recorta a `max` palabras sin dejar artículos ni preposiciones colgando. */
export function limitWords(text: string, max: number): string {
  const list = words(text).slice(0, max);
  while (list.length > 1 && DANGLING.has(fold(list[list.length - 1] ?? ''))) list.pop();
  return list.join(' ').replace(/[\s,;:·-]+$/u, '');
}

/**
 * Recorta a `max` caracteres por palabra completa, sin dejar artículos ni preposiciones
 * colgando. Solo corta dentro de una palabra si la primera ya supera `max` (no hay otra forma
 * de respetar el límite del esquema).
 */
export function truncate(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max + 1);
  const space = head.search(/\s\S*$/u);
  if (space <= 0) return t.slice(0, max).trimEnd();
  const list = words(head.slice(0, space));
  while (list.length > 1 && DANGLING.has(fold(list[list.length - 1] ?? ''))) list.pop();
  return list.join(' ').replace(/[\s,;:·-]+$/u, '');
}
