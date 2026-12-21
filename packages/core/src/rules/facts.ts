import type { FactKey, PropertyFacts } from '../schemas/property.js';
import { OPERATIONS, PROPERTY_TYPES, type Operation, type PropertyType } from '../vocab.js';
import { parseCount, parseSpanishNumber } from './numbers.js';
import { fold } from './text.js';

/** Datos extraídos de la nota con todos los candidatos admisibles por campo. */
export interface NoteFacts {
  propertyType: PropertyType | null;
  operation: Operation | null;
  location: string | null;
  price: number[];
  areaM2: number[];
  rooms: number[];
  bathrooms: number[];
}

const NUM = String.raw`(\d[\d.,]*)`;
const COUNT = String.raw`(\d+|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)`;
const PRICE_RE = new RegExp(
  String.raw`${NUM}\s*(k|mil|m|mill[oó]n|millones)?\s*(?:€|eur(?:os)?\b)`,
  'giu',
);
/** v2: también acepta "precio 350.000" sin moneda (ambigüedad 6 de la auditoría). */
const PRICE_KEYWORD_RE = new RegExp(
  String.raw`precio\s*(?:de|:)?\s*${NUM}\s*(k|mil|m|mill[oó]n|millones)?`,
  'giu',
);
const AREA_RE = new RegExp(String.raw`${NUM}\s*(?:m2|m²|mts?\b|metros)`, 'giu');
const ROOMS_RE = new RegExp(
  String.raw`\b${COUNT}\s*(?:habs?\b|habitaci[oó]n(?:es)?|dorm(?:s|itorios?)?\b)`,
  'giu',
);
const BATHS_RE = new RegExp(String.raw`\b${COUNT}\s*(baños?|aseos?)`, 'giu');
const LOCATION_RE =
  /\ben\s+((?:\p{Lu}[\p{L}'-]*)(?:\s+(?:i|de|del|la|el|les|d'|y)?\s*\p{Lu}[\p{L}'-]*)*(?:,\s*\p{Lu}[\p{L}'-]*(?:\s+\p{Lu}[\p{L}'-]*)*)?)/u;

function scale(value: number, suffix: string | undefined): number {
  const s = fold(suffix ?? '');
  if (s === 'k' || s === 'mil') return value * 1_000;
  if (s === 'm' || s.startsWith('millon')) return value * 1_000_000;
  return value;
}

function uniq(values: number[]): number[] {
  return [...new Set(values)];
}

export function parseNoteFacts(note: string | undefined): NoteFacts {
  const text = note ?? '';
  const folded = fold(text);
  const propertyType =
    PROPERTY_TYPES.find((t) => new RegExp(String.raw`\b${fold(t)}s?\b`).test(folded)) ?? null;
  const operation =
    OPERATIONS.find((o) => folded.includes(o)) ??
    (/\bse vende\b/.test(folded) ? 'venta' : /\bse alquila\b/.test(folded) ? 'alquiler' : null);

  const price: number[] = [];
  for (const re of [PRICE_RE, PRICE_KEYWORD_RE]) {
    for (const m of text.matchAll(re)) {
      const n = parseSpanishNumber(m[1] ?? '');
      if (n !== null && n > 0) price.push(scale(n, m[2]));
    }
  }
  const areaM2 = [...text.matchAll(AREA_RE)]
    .map((m) => parseSpanishNumber(m[1] ?? ''))
    .filter((n): n is number => n !== null && n > 0);
  const rooms = [...text.matchAll(ROOMS_RE)]
    .map((m) => parseCount(m[1] ?? ''))
    .filter((n): n is number => n !== null);
  const bathParts = [...text.matchAll(BATHS_RE)]
    .map((m) => parseCount(m[1] ?? ''))
    .filter((n): n is number => n !== null);
  const bathrooms =
    bathParts.length > 1 ? [...bathParts, bathParts.reduce((a, b) => a + b, 0)] : bathParts;
  const location = text.match(LOCATION_RE)?.[1]?.trim() ?? null;

  return {
    propertyType,
    operation,
    location,
    price: uniq(price),
    areaM2: uniq(areaM2),
    rooms: uniq(rooms),
    bathrooms: uniq(bathrooms),
  };
}

export function hasValidPrice(price: number | null | undefined): price is number {
  return typeof price === 'number' && Number.isFinite(price) && price >= 100;
}

function sameNumber(key: FactKey, a: number, b: number): boolean {
  if (key === 'areaM2') return Math.abs(a - b) <= 0.5;
  if (key === 'price') return Math.abs(a - b) <= Math.max(1, b * 0.005);
  return a === b;
}

function locationParts(loc: string): string[] {
  return fold(loc)
    .split(/[,/()-]/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export function sameLocation(a: string, b: string): boolean {
  const pa = locationParts(a);
  const pb = locationParts(b);
  return pa.some((p) => pb.includes(p)) || fold(a).includes(fold(b)) || fold(b).includes(fold(a));
}

export interface AiProperty {
  propertyType: string | null;
  operation: string | null;
  price: number | null;
  location: string | null;
  areaM2: number | null;
  rooms: number | null;
  bathrooms: number | null;
}

export interface ResolvedFacts {
  facts: PropertyFacts;
  warnings: string[];
}

type NumericKey = 'price' | 'areaM2' | 'rooms' | 'bathrooms';
const NUMERIC_KEYS: readonly NumericKey[] = ['price', 'areaM2', 'rooms', 'bathrooms'];

/**
 * Resuelve los datos del inmueble con jerarquía estricta:
 * estructurado (facts) > nota (`note`) > IA verificada. Una cifra o ubicación
 * de la IA sin respaldo en facts/nota se descarta.
 */
export function resolveFacts(
  structured: PropertyFacts,
  note: NoteFacts,
  ai: AiProperty,
): ResolvedFacts {
  const warnings: string[] = [];
  const out: PropertyFacts = {};

  for (const key of NUMERIC_KEYS) {
    const given = structured[key];
    const aiValue = ai[key];
    const candidates = note[key];
    if (given !== undefined) {
      out[key] = given;
      if (aiValue !== null && !sameNumber(key, aiValue, given)) {
        warnings.push(`${key}: la IA propuso ${aiValue}; se usa el dato estructurado ${given}`);
      }
    } else if (candidates.length > 0) {
      const match =
        aiValue === null ? undefined : candidates.find((c) => sameNumber(key, aiValue, c));
      out[key] = match ?? candidates[0]!;
      if (aiValue !== null && match === undefined) {
        warnings.push(`${key}: la IA propuso ${aiValue}; se usa el de la nota ${candidates[0]}`);
      }
    } else if (aiValue !== null) {
      warnings.push(`${key}: descartado ${aiValue} (no consta en los datos ni en la nota)`);
    }
  }
  if (out.price !== undefined && !hasValidPrice(out.price)) delete out.price;

  // Ubicación
  if (structured.location !== undefined) {
    out.location = structured.location;
  } else if (note.location !== null) {
    out.location = note.location;
    if (ai.location && !sameLocation(ai.location, note.location)) {
      warnings.push(`location: la IA propuso "${ai.location}"; se usa la de la nota`);
    }
  } else if (ai.location) {
    warnings.push(`location: descartada "${ai.location}" (no consta en los datos ni en la nota)`);
  }

  // Tipo y operación: se aceptan de la IA si son del vocabulario y nada los contradice.
  const aiType = PROPERTY_TYPES.find((t) => fold(t) === fold(ai.propertyType ?? ''));
  const type = structured.propertyType ?? note.propertyType ?? aiType;
  if (type !== undefined && type !== null) out.propertyType = type;
  const aiOp = OPERATIONS.find((o) => o === fold(ai.operation ?? ''));
  const operation = structured.operation ?? note.operation ?? aiOp;
  if (operation !== undefined && operation !== null) out.operation = operation;

  return { facts: out, warnings };
}
