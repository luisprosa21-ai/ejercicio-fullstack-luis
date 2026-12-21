import type { PropertyFacts } from '../schemas/property.js';
import { hasValidPrice } from './facts.js';
import { formatNumberEs, parseCount, parseSpanishNumber } from './numbers.js';
import { fold, limitWords, truncate, words } from './text.js';

export const COPY_LIMITS = { hookWords: 4, titleWords: 5, subtitleWords: 4 } as const;

const PRICE_MENTION = /€|\beur(?:os)?\b|\bprecio\b|\d[\d.,]*\s*(?:k|mil|millones?)\b/i;
/** Unidades que delatan que una cifra NO es el precio (superficie, estancias, plantas…). */
const NON_PRICE_UNIT =
  /^\s*(?:m2|m²|m\b|mts?\b|metros|habs?\b|habitaci|dormitorio|baño|aseo|plantas?\b|%)/iu;

/** La cifra exacta del precio aparece en el texto aunque no lleve €, k ni mil ("Desde 350.000"). */
function mentionsPriceFigure(text: string, price: number): boolean {
  for (const m of text.matchAll(/\d[\d.,]*/g)) {
    const token = m[0].replace(/[.,]+$/, '');
    if (NON_PRICE_UNIT.test(text.slice((m.index ?? 0) + m[0].length))) continue;
    if (parseSpanishNumber(token) === price) return true;
  }
  return false;
}

/** Menciones de precio: símbolos/palabras de moneda y, si se conoce, la cifra exacta de `price`. */
export function mentionsPrice(text: string, price?: number | null): boolean {
  if (PRICE_MENTION.test(text)) return true;
  return hasValidPrice(price) && mentionsPriceFigure(text, price);
}

/** Veto duro solo para spam inequívoco; el resto del tono lo guía el prompt. */
const PORTAL_PATTERNS = [
  /oportunidad [uú]nica/i,
  /no te lo pierdas/i,
  /ocasi[oó]n [uú]nica/i,
  /\bchollo\b/i,
  /\bllame ya\b/i,
];
export function isPortalCliche(text: string): boolean {
  return PORTAL_PATTERNS.some((re) => re.test(text));
}

/** Atributos que no deben mencionarse si no constan como visibles o en la nota. */
const OFF_CAMERA: readonly (readonly string[])[] = [
  ['garaje', 'parking', 'aparcamiento'],
  ['trastero'],
  ['jardin'],
  ['ascensor'],
  ['piscina'],
  ['terraza'],
];

function offCameraMention(text: string, evidence: string): string | null {
  const f = fold(text);
  const e = fold(evidence);
  for (const synonyms of OFF_CAMERA) {
    const term = synonyms.find((t) => f.includes(t));
    if (term && !synonyms.some((t) => e.includes(t))) return term;
  }
  return null;
}

/** Palabras que indican que la cifra describe una parte del inmueble, no el total. */
const PART_WORDS =
  /\b(?:terraza|jardin|patio|balcon|porche|salon|comedor|cocina|dormitorio|habitacion|suite|bano|aseo|vestidor|estudio|despacho|garaje|trastero|planta|piscina|solarium|buhardilla|sotano)/;

const FIGURE_RE =
  /(\d[\d.,]*|un|una|dos|tres|cuatro|cinco|seis)\s*(m2|m²|metros|habs?\b|habitaci[oó]n(?:es)?|dormitorios?|baños?)/giu;

type FigureUnit = 'm2' | 'baths' | 'rooms';

function figureUnit(raw: string): FigureUnit {
  const unit = fold(raw);
  return unit.startsWith('m') ? 'm2' : unit.startsWith('ba') ? 'baths' : 'rooms';
}

function parseFigure(value: string, unit: FigureUnit): number | null {
  return unit === 'm2' ? parseSpanishNumber(value) : parseCount(value);
}

/** Cifras con unidad que aparecen literalmente en la nota del comercial (p. ej. "parcela de 611 m²"). */
function noteFigures(note: string): { n: number; unit: FigureUnit }[] {
  return [...note.matchAll(FIGURE_RE)].flatMap((m) => {
    const unit = figureUnit(m[2] ?? '');
    const n = parseFigure(m[1] ?? '', unit);
    return n === null ? [] : [{ n, unit }];
  });
}

/**
 * Cifras con unidad que contradicen los datos resueltos del inmueble.
 * Una cifra que consta literalmente en la `note` (misma cifra y unidad) siempre se acepta.
 */
export function figureMismatches(text: string, facts: PropertyFacts, note = ''): string[] {
  const out: string[] = [];
  const fromNote = noteFigures(note);
  // Contexto sin las propias cifras: "2 baños y 3 habitaciones" no es una cifra parcial.
  const partial = PART_WORDS.test(fold(text.replace(FIGURE_RE, ' ')));
  for (const m of text.matchAll(FIGURE_RE)) {
    const unit = figureUnit(m[2] ?? '');
    const n = parseFigure(m[1] ?? '', unit);
    if (n === null) continue;
    if (fromNote.some((f) => f.unit === unit && Math.abs(f.n - n) <= 0.5)) continue;
    const expected =
      unit === 'm2' ? facts.areaM2 : unit === 'baths' ? facts.bathrooms : facts.rooms;
    if (expected === undefined) {
      out.push(m[0]);
      continue;
    }
    // Cifra parcial ("Terraza de 25 m²", "Suite con un baño"): basta con que no supere el total.
    if (partial ? n > expected + 0.5 : Math.abs(expected - n) > 0.5) out.push(m[0]);
  }
  return out;
}

export interface CopyContext {
  facts: PropertyFacts;
  /** Texto con lo que consta como visible o declarado (nota + inventario). */
  evidence: string;
  /** Nota literal del comercial: respalda cifras parciales (p. ej. superficie de parcela). */
  note?: string;
}

/** Limpia un texto de rótulo; devuelve '' si debe descartarse, con el motivo. */
export function cleanLabel(
  raw: string,
  maxWords: number,
  ctx: CopyContext,
): { text: string; reason: string | null } {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return { text: '', reason: null };
  if (mentionsPrice(text, ctx.facts.price))
    return { text: '', reason: 'precio fuera de la end card' };
  if (isPortalCliche(text)) return { text: '', reason: 'cliché de portal' };
  const off = offCameraMention(text, ctx.evidence);
  if (off) return { text: '', reason: `menciona "${off}" sin evidencia` };
  const mismatch = figureMismatches(text, ctx.facts, ctx.note);
  if (mismatch.length > 0) return { text: '', reason: `cifra no verificada "${mismatch[0]}"` };
  return { text: limitWords(text, maxWords), reason: null };
}

/** Elimina el subtítulo si repite lo que ya dice el título. */
export function dedupeSubtitle(title: string, subtitle: string): string {
  if (!subtitle) return subtitle;
  const titleWords = new Set(words(fold(title)).filter((w) => w.length > 3));
  const subWords = words(fold(subtitle)).filter((w) => w.length > 3);
  if (subWords.length > 0 && subWords.every((w) => titleWords.has(w))) return '';
  return subtitle;
}

export function formatPrice(price: number, operation: PropertyFacts['operation']): string {
  return `${formatNumberEs(price)} €${operation === 'alquiler' ? '/mes' : ''}`;
}

/** Línea de datos de la end card, construida SIEMPRE de forma determinista desde los datos. */
export function buildDetailsLine(facts: PropertyFacts, showPrice: boolean): string {
  const parts: string[] = [];
  if (facts.rooms !== undefined && facts.rooms > 0) parts.push(`${facts.rooms} hab`);
  if (facts.bathrooms !== undefined && facts.bathrooms > 0) {
    parts.push(`${facts.bathrooms} ${facts.bathrooms === 1 ? 'baño' : 'baños'}`);
  }
  if (facts.areaM2 !== undefined) parts.push(`${formatNumberEs(facts.areaM2)} m²`);
  if (showPrice && hasValidPrice(facts.price))
    parts.push(formatPrice(facts.price, facts.operation));
  return truncate(parts.join(' · '), 120);
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Titular por defecto: "<tipo> en <ubicación>" omitiendo nulos. */
export function fallbackHeadline(facts: PropertyFacts): string {
  const type = facts.propertyType ? capitalize(facts.propertyType) : '';
  const loc = facts.location ?? '';
  if (type && loc) return `${type} en ${loc}`;
  return type || loc;
}

export const COPY_DEFAULTS = {
  hook: 'Descubre este inmueble',
  endCardHeadline: 'Tu próximo hogar',
  cta: 'Pide información por DM',
} as const;
