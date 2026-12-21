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

/** Número suelto ("2", "1.200", "3,5"): tras un corte ha perdido la palabra que cuantificaba. */
const BARE_NUMBER = /^\d+(?:[.,]\d+)*$/u;

/**
 * Limpia el final de un texto recortado: quita artículos, preposiciones, conjunciones y números
 * que se han quedado sin su sustantivo ("85 m² y 2" → "85 m²"). Si no queda nada con sentido,
 * devuelve cadena vacía (mejor sin texto que con un residuo).
 */
function tidyCut(list: string[]): string {
  const out = [...list];
  for (;;) {
    const last = out[out.length - 1];
    if (last === undefined) break;
    const bare = last.replace(/[\s,;:·-]+$/u, '');
    if (bare && !DANGLING.has(fold(bare)) && !BARE_NUMBER.test(bare)) break;
    out.pop();
  }
  return out.join(' ').replace(/[\s,;:·-]+$/u, '');
}

/** Recorta a `max` palabras sin dejar artículos, preposiciones ni números colgando. */
export function limitWords(text: string, max: number): string {
  const all = words(text);
  if (all.length > max) return tidyCut(all.slice(0, max));
  while (all.length > 1 && DANGLING.has(fold(all[all.length - 1] ?? ''))) all.pop();
  return all.join(' ').replace(/[\s,;:·-]+$/u, '');
}

/**
 * Recorta a `max` caracteres por palabra completa, sin dejar artículos, preposiciones ni
 * números colgando. Solo corta dentro de una palabra si la primera ya supera `max` (no hay otra forma
 * de respetar el límite del esquema).
 */
export function truncate(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max + 1);
  const space = head.search(/\s\S*$/u);
  if (space <= 0) return t.slice(0, max).trimEnd();
  return tidyCut(words(head.slice(0, space)));
}
