import type { PropertyFacts } from '../schemas/property.js';
import { hasValidPrice } from './facts.js';
import { formatNumberEs, parseCount, parseSpanishNumber } from './numbers.js';
import { fold, limitWords, truncate, words } from './text.js';

export const COPY_LIMITS = { hookWords: 4, titleWords: 5, subtitleWords: 4 } as const;

const PRICE_MENTION = /€|\beur(?:os)?\b|\bprecio\b|\d[\d.,]*\s*(?:k|mil|millones?)\b/i;
export function mentionsPrice(text: string): boolean {
  return PRICE_MENTION.test(text);
}

const PORTAL_PATTERNS = [
  /oportunidad [uú]nica/i,
  /no te lo pierdas/i,
  /ocasi[oó]n [uú]nica/i,
  /\bchollo\b/i,
  /inmejorable/i,
  /para entrar a vivir/i,
  /luminoso y espacioso/i,
  /a estrenar/i,
  /\bllame ya\b/i,
];
export function isPortalCliche(text: string): boolean {
  return PORTAL_PATTERNS.some((re) => re.test(text));
}

/** Atributos que no deben mencionarse si no constan como visibles o en la nota. */
const OFF_CAMERA = ['parking', 'garaje', 'trastero', 'jardin', 'ascensor', 'piscina', 'terraza'];

function offCameraMention(text: string, evidence: string): string | null {
  const f = fold(text);
  const e = fold(evidence);
  return OFF_CAMERA.find((term) => f.includes(term) && !e.includes(term)) ?? null;
}

const FIGURE_RE =
  /(\d[\d.,]*|un|una|dos|tres|cuatro|cinco|seis)\s*(m2|m²|metros|habs?\b|habitaci[oó]n(?:es)?|dormitorios?|baños?)/giu;

/** Cifras con unidad que contradicen los datos resueltos del inmueble. */
export function figureMismatches(text: string, facts: PropertyFacts): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(FIGURE_RE)) {
    const unit = fold(m[2] ?? '');
    const n = unit.startsWith('m') ? parseSpanishNumber(m[1] ?? '') : parseCount(m[1] ?? '');
    if (n === null) continue;
    const expected = unit.startsWith('m')
      ? facts.areaM2
      : unit.startsWith('ba')
        ? facts.bathrooms
        : facts.rooms;
    if (expected === undefined || Math.abs(expected - n) > 0.5) out.push(m[0]);
  }
  return out;
}

export interface CopyContext {
  facts: PropertyFacts;
  /** Texto con lo que consta como visible o declarado (nota + inventario). */
  evidence: string;
}

/** Limpia un texto de rótulo; devuelve '' si debe descartarse, con el motivo. */
export function cleanLabel(
  raw: string,
  maxWords: number,
  ctx: CopyContext,
): { text: string; reason: string | null } {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return { text: '', reason: null };
  if (mentionsPrice(text)) return { text: '', reason: 'precio fuera de la end card' };
  if (isPortalCliche(text)) return { text: '', reason: 'cliché de portal' };
  const off = offCameraMention(text, ctx.evidence);
  if (off) return { text: '', reason: `menciona "${off}" sin evidencia` };
  const mismatch = figureMismatches(text, ctx.facts);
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
