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

export function truncate(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : t.slice(0, max).trimEnd();
}
