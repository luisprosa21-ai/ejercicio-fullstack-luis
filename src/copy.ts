/**
 * Reglas de copy aplicadas en código (el prompt las pide, pero un modelo puede desobedecer):
 * títulos ≤ 5 palabras y subtítulos ≤ 4, sin palabras ni ciudad repetidas entre título y subtítulo,
 * sin copy literal de portal, sin precio en los clips (solo en la end card) y sin extras que no se ven.
 * Funciones puras: se prueban sin IA.
 */

export const CAPTION_MAX_WORDS = 5;
export const SUBTITLE_MAX_WORDS = 4;
export const HOOK_MAX_WORDS = 7;

const PRICE_PATTERN =
  /(?:\d{1,3}(?:[.\s]\d{3})+|\d+(?:[.,]\d+)?)\s*(?:k|mil|millones?|m)?\s*(?:€|eur(?:os)?\b)(?:\s*\/\s*mes)?|€\s*\d[\d.,]*(?:\s*(?:k|mil))?/i;

/** Detecta un precio escrito con "€"/euros o la cifra exacta del precio normalizado (p. ej. "350.000"). */
export function mentionsPrice(value: string, price: number | null): boolean {
  if (PRICE_PATTERN.test(value)) return true;
  if (price === null) return false;
  const variants = [String(price), new Intl.NumberFormat('es-ES').format(price), new Intl.NumberFormat('en-US').format(price)];
  if (price >= 1000 && price % 1000 === 0) variants.push(`${price / 1000}k`, `${price / 1000} mil`);
  const normalized = value.toLowerCase();
  return variants.some((v) => normalized.includes(v.toLowerCase()));
}

const STOPWORDS = new Set(
  'a al ante bajo con de del desde el en entre hacia la las lo los mas más mi muy o para por que se sin so sobre su sus tu tus un una unos unas y e ni ya cada todo toda'.split(' '),
);

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

/** Palabras con contenido (≥ 4 letras, sin artículos ni preposiciones), en forma simple para comparar. */
function contentWords(s: string): Set<string> {
  return new Set(
    fold(s)
      .split(/[^a-z0-9ñ]+/)
      .filter((w) => w.length >= 4 && !STOPWORDS.has(w))
      .map((w) => w.replace(/(es|s)$/, '')),
  );
}

/** Recorta a N palabras sin dejar colgando una preposición o artículo al final ("Luz que entra sin"). */
export function limitWords(s: string, n: number): string {
  const words = s.split(/\s+/).filter(Boolean).slice(0, n);
  while (words.length > 1 && STOPWORDS.has(fold(words[words.length - 1]).replace(/[^a-z]/g, ''))) words.pop();
  return words.join(' ').replace(/[,;:·-]+$/, '').trim();
}

/** Subtítulo por partes ("3 hab. · 95 m²"): se conservan partes enteras mientras quepan en N palabras. */
function limitSubtitle(s: string, n: number): string {
  const parts = splitParts(s);
  if (parts.length <= 1) return limitWords(s, n);
  const kept: string[] = [];
  let count = 0;
  for (const part of parts) {
    const words = part.split(/\s+/).filter(Boolean).length;
    if (count + words > n) break;
    kept.push(part);
    count += words;
  }
  return kept.length ? kept.join(' · ') : limitWords(parts[0], n);
}

const splitParts = (s: string) => s.split('·').map((x) => x.trim()).filter(Boolean);

/**
 * Copy de portal: estancia + descriptor de anuncio ("Cocina americana totalmente equipada",
 * "Dormitorio principal con armarios", "Baño completo recién reformado", "Salón luminoso con chimenea").
 */
const PORTAL_PATTERNS = [
  /\b(totalmente|completamente)\s+(equipad|amueblad|reformad)/,
  /\brecien\s+reformad/,
  /^(amplia?o?\s+)?(cocina|bano|aseo|dormitorio|habitacion|salon|comedor|salon-comedor)\b.*\b(con|americana|completo|completa|principal|luminoso|luminosa|amplio|amplia|equipad\w*|reformad\w*|exterior|independiente|en suite)\b/,
];

export function isPortalCopy(s: string): boolean {
  const f = fold(s).trim();
  return f.length > 0 && PORTAL_PATTERNS.some((re) => re.test(f));
}

/** Extras que casi nunca salen en el vídeo: solo se permiten en un clip si el inventario visible los incluye. */
const OFF_CAMERA: { re: RegExp; keys: string[] }[] = [
  { re: /\b(parking|garaje|aparcamiento|plaza de garaje)\b/, keys: ['parking', 'garaje', 'aparcamiento'] },
  { re: /\btrastero\b/, keys: ['trastero'] },
  { re: /\bjardin\b/, keys: ['jardin'] },
  { re: /\bascensor\b/, keys: ['ascensor'] },
];

function mentionsOffCamera(s: string, visible: string): boolean {
  const f = fold(s);
  return OFF_CAMERA.some(({ re, keys }) => re.test(f) && !keys.some((k) => visible.includes(k)));
}

export interface CopyClip {
  caption: string;
  subtitle_detail: string;
  text_layout?: string;
}

export interface CopyContext {
  price: number | null;
  /** Elementos del value_inventory (lo que realmente se ve). */
  visible: string[];
}

export function sanitizeCopy<C extends CopyClip>(
  plan: { hook_title: string; clips: C[] },
  ctx: CopyContext,
): { hook_title: string; clips: C[]; warnings: string[] } {
  const warnings: string[] = [];
  const visible = fold(ctx.visible.join(' | '));
  const dropPrice = (s: string, where: string) => {
    if (!s || !mentionsPrice(s, ctx.price)) return s;
    warnings.push(`precio fuera de la end card (${where}): "${s}"`);
    return '';
  };

  let hook = limitWords(plan.hook_title, HOOK_MAX_WORDS);
  if (mentionsPrice(hook, ctx.price)) {
    warnings.push(`precio en el hook: "${hook}"`);
    hook = limitWords(hook.replace(PRICE_PATTERN, '').replace(/\s+/g, ' ').trim(), HOOK_MAX_WORDS);
  }

  const clips = plan.clips.map((clip, i) => {
    let caption = limitWords(dropPrice(clip.caption, `clip ${i + 1}`), CAPTION_MAX_WORDS);
    if (caption && isPortalCopy(caption)) {
      warnings.push(`copy de portal descartado en clip ${i + 1}: "${caption}"`);
      caption = '';
    }
    if (caption && mentionsOffCamera(caption, visible)) {
      warnings.push(`atributo fuera de cámara en clip ${i + 1}: "${caption}"`);
      caption = '';
    }

    // Partes del subtítulo: fuera precio, extras que no se ven, clichés y palabras ya dichas en el título.
    const title = i === 0 ? hook : caption;
    const titleWords = contentWords(title);
    const parts = splitParts(dropPrice(clip.subtitle_detail, `subtítulo clip ${i + 1}`)).filter((part) => {
      if (mentionsPrice(part, ctx.price) || mentionsOffCamera(part, visible) || isPortalCopy(part)) return false;
      const repeated = [...contentWords(part)].some((w) => titleWords.has(w));
      if (repeated) warnings.push(`palabra repetida entre título y subtítulo en clip ${i + 1}: "${title}" / "${part}"`);
      return !repeated;
    });
    const subtitle = limitSubtitle(parts.join(' · '), SUBTITLE_MAX_WORDS);
    return { ...clip, caption, subtitle_detail: subtitle };
  });

  for (const w of warnings) console.warn(`[copy] ${w}`);
  return { hook_title: hook || plan.hook_title, clips, warnings };
}
