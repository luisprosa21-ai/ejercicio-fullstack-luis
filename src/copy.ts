/**
 * Reglas de copy aplicadas en código (el prompt las pide, pero un modelo puede desobedecer):
 * títulos ≤ 5 palabras y subtítulos ≤ 4, sin palabras ni ciudad repetidas entre título y subtítulo,
 * sin copy literal de portal, sin precio en los clips (solo en la end card) y sin extras que no se ven.
 * Funciones puras: se prueban sin IA.
 */

export const CAPTION_MAX_WORDS = 5;
export const SUBTITLE_MAX_WORDS = 4;
/** Hook centrado: 4 palabras como máximo para que quepa en 1–2 líneas sin tapar el punto focal. */
export const HOOK_MAX_WORDS = 4;
/** Clips finales que no pueden repetir ciudad ni sustantivos emotivos de la end card. */
export const END_CARD_LOOKBACK = 3;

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
 * Copy de portal: solo los clichés de anuncio reales ("totalmente equipada", "recién reformado",
 * "con armarios", "baño completo", "en suite"). Un título descriptivo como "Cocina abierta con barra"
 * o "Salón con chimenea" no es copy de portal.
 */
const PORTAL_PATTERNS = [
  /\b(totalmente|completamente)\s+(equipad|amueblad|reformad)/,
  /\brecien\s+reformad/,
  /\bcon\s+armarios?\b/,
  /\b(bano|aseo)\s+complet[oa]\b/,
  /\ben[\s-]suite\b/,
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
  subtitle_detail?: string;
  text_layout?: string;
}

export interface CopyContext {
  price: number | null;
  /** Elementos del value_inventory (lo que realmente se ve). */
  visible: string[];
  /** Lo que la IA marca como visible (visual_highlights): también cuenta como visto. */
  highlights?: string[];
  /** Estancias de los planos ("jardín", "garaje"...): si hay un plano de ese sitio, se ve. */
  rooms?: string[];
}

export function sanitizeCopy<C extends CopyClip>(
  plan: { hook_title: string; clips: C[] },
  ctx: CopyContext,
): { hook_title: string; clips: C[]; warnings: string[] } {
  const warnings: string[] = [];
  // Visible = inventario + lo que la IA marca como visible + estancias de los planos.
  const visible = fold([...ctx.visible, ...(ctx.highlights ?? []), ...(ctx.rooms ?? [])].join(' | '));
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
    const parts = splitParts(dropPrice(clip.subtitle_detail ?? '', `subtítulo clip ${i + 1}`)).filter((part) => {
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

/** Sustantivos emotivos que cansan si se repiten entre los últimos clips y la end card. */
const EMOTIVE_NOUNS = [
  'refugio', 'hogar', 'oasis', 'paraiso', 'santuario', 'rincon', 'remanso', 'joya', 'sueno', 'eden',
  'retiro', 'escapada', 'nido', 'tesoro', 'encanto', 'calma', 'templo', 'capricho',
].map((w) => w.replace(/(es|s)$/, ''));

export interface EndCardCopy {
  headline: string;
  details_line: string;
  cta: string;
}

/**
 * Sin repeticiones léxicas al cierre:
 * - la ciudad no aparece a la vez en el headline y en details_line (se quita la parte de details_line);
 * - los últimos clips no repiten la ciudad ni los sustantivos emotivos de la end card (se quita el
 *   título o la parte del subtítulo que los repite; la end card manda porque es lo último que se lee).
 */
export function sanitizeEndCard<C extends CopyClip>(
  endCard: EndCardCopy,
  clips: C[],
  ctx: { location: string | null; price: number | null },
): { end_card: EndCardCopy; clips: C[]; warnings: string[] } {
  const warnings: string[] = [];
  const headlineWords = contentWords(endCard.headline);
  const cityWords = contentWords(ctx.location ?? '');

  const parts = splitParts(endCard.details_line).filter((part) => {
    if (mentionsPrice(part, ctx.price)) return true;
    const repeated = [...contentWords(part)].some((w) => headlineWords.has(w));
    if (repeated) warnings.push(`end card: "${part}" repite el headline "${endCard.headline}"`);
    return !repeated;
  });
  const end_card = { ...endCard, details_line: parts.join(' · ') };

  const closing = new Set(
    [...contentWords(`${end_card.headline} ${end_card.details_line}`)].filter((w) => cityWords.has(w) || EMOTIVE_NOUNS.includes(w)),
  );
  const from = Math.max(1, clips.length - END_CARD_LOOKBACK);
  const out = clips.map((clip, i) => {
    if (i < from || !closing.size) return clip;
    const hits = (text: string) => [...contentWords(text)].some((w) => closing.has(w));
    let { caption, subtitle_detail } = clip;
    if (caption && hits(caption)) {
      warnings.push(`clip ${i + 1}: "${caption}" repite la end card`);
      caption = '';
    }
    if (subtitle_detail && hits(subtitle_detail)) {
      subtitle_detail = splitParts(subtitle_detail).filter((part) => !hits(part)).join(' · ');
      warnings.push(`clip ${i + 1}: subtítulo recortado por repetir la end card`);
    }
    return { ...clip, caption, subtitle_detail };
  });

  for (const w of warnings) console.warn(`[copy] ${w}`);
  return { end_card, clips: out, warnings };
}
