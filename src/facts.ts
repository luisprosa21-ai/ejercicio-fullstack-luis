import type { PropertyData } from './openai.service';

/**
 * Datos del inmueble: extracción de la nota y contraste determinista (fase 2).
 *
 * La nota del comercial es la fuente de verdad de las cifras que se publican. La IA puede leer mal,
 * oír una cifra en el audio o inventarla (p. ej. "Marbella · 450.000 €" con una nota de Creixell y
 * 350.000 €), y una cifra falsa en un anuncio publicado no es aceptable. Reglas (modo estricto):
 * - si la nota trae el dato y la IA da otro valor, manda la nota;
 * - si la nota trae varios candidatos (p. ej. parcela y construidos), vale cualquiera de ellos;
 * - si la nota no trae el dato, el de la IA se elimina (no se puede verificar).
 *
 * Solo se importan tipos de openai.service: sin dependencias circulares en tiempo de ejecución.
 */

const NUMBER_WORDS: Record<string, number> = {
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
};

const TYPES = ['ático', 'atico', 'dúplex', 'duplex', 'piso', 'chalet', 'adosado', 'villa', 'casa', 'apartamento', 'estudio', 'loft', 'bajo', 'local', 'oficina', 'nave', 'finca'];

const ROOM_NOUNS = 'habs?|habitaciones|habitación|dormitorios?|dorms?';
const BATH_NOUNS = 'baños?|aseos?';
const AREA_RE = /(\d+(?:[.,]\d+)?)\s*(?:m2|m²|mts|metros)/gi;
const PRICE_RES = [
  /(\d{1,3}(?:[.\s]\d{3})+|\d+(?:[.,]\d+)?)\s*(k|mil|m|millones?|mill[oó]n)?\s*(?:€|eur\b|euros)/gi,
  /€\s*(\d{1,3}(?:[.\s]\d{3})+|\d+(?:[.,]\d+)?)\s*(k|mil|m)?/gi,
];

export function parseSpanishNumber(raw: string): number | null {
  const token = raw.trim().toLowerCase();
  if (NUMBER_WORDS[token] !== undefined) return NUMBER_WORDS[token];
  const n = Number(token.replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function countRe(nouns: string, flags = 'iu'): RegExp {
  return new RegExp(`(?<!\\p{L})(\\d+|${Object.keys(NUMBER_WORDS).join('|')})\\s*(?:${nouns})(?!\\p{L})`, flags);
}

function countBefore(text: string, nouns: string): number | null {
  const m = text.match(countRe(nouns));
  return m ? parseSpanishNumber(m[1]) : null;
}

function priceFrom(match: RegExpMatchArray): number | null {
  const base = parseSpanishNumber(match[1]);
  const unit = (match[2] ?? '').toLowerCase();
  const factor = unit === 'k' || unit === 'mil' ? 1_000 : unit.startsWith('m') ? 1_000_000 : 1;
  return base === null ? null : Math.round(base * factor);
}

/** Primer valor de cada dato en la nota (lo usan el modo demo y el contraste). */
export function parsePropertyInfo(info: string): PropertyData {
  const text = info.replace(/\s+/g, ' ');
  const lower = text.toLowerCase();

  const priceMatch = text.match(new RegExp(PRICE_RES[0].source, 'i')) ?? text.match(new RegExp(PRICE_RES[1].source, 'i'));
  const areaMatch = text.match(new RegExp(AREA_RE.source, 'i'));
  // \b de JS no reconoce letras acentuadas ("Ático"): se usan lookarounds Unicode.
  const typeWord = TYPES.find((t) => new RegExp(`(?<!\\p{L})${t}(?!\\p{L})`, 'iu').test(lower));
  const locationMatch = text.match(/(?<!\p{L})en\s+(\p{Lu}[\p{L}'-]+(?:\s+(?:(?:de|del|la|las|los|i)\s+)*\p{Lu}[\p{L}'-]+)*)/u);

  return {
    type: typeWord ? typeWord.charAt(0).toUpperCase() + typeWord.slice(1) : null,
    operation: /alquil|renta/.test(lower) ? 'alquiler' : /traspas/.test(lower) ? 'traspaso' : /vend|venta/.test(lower) ? 'venta' : null,
    price: priceMatch ? priceFrom(priceMatch) : null,
    location: locationMatch ? locationMatch[1] : null,
    area_m2: areaMatch ? parseSpanishNumber(areaMatch[1]) : null,
    rooms: countBefore(text, ROOM_NOUNS),
    bathrooms: countBefore(text, BATH_NOUNS),
  };
}

/** Todos los candidatos de cada cifra en la nota (una nota puede dar parcela y construidos, o 2 baños y 1 aseo). */
export function noteCandidates(info: string): { price: number[]; area_m2: number[]; rooms: number[]; bathrooms: number[] } {
  const text = info.replace(/\s+/g, ' ');
  const all = (re: RegExp, map: (m: RegExpMatchArray) => number | null) =>
    [...text.matchAll(re)].map(map).filter((n): n is number => n !== null);
  return {
    price: PRICE_RES.flatMap((re) => all(re, priceFrom)),
    area_m2: all(AREA_RE, (m) => parseSpanishNumber(m[1])),
    rooms: all(countRe(ROOM_NOUNS, 'giu'), (m) => parseSpanishNumber(m[1])),
    // "2 baños y 1 aseo": también vale el total (3) si la IA los suma.
    bathrooms: withSum(all(countRe(BATH_NOUNS, 'giu'), (m) => parseSpanishNumber(m[1]))),
  };
}

function withSum(list: number[]): number[] {
  return list.length > 1 ? [...list, list.reduce((s, n) => s + n, 0)] : list;
}

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const close = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= Math.max(tolerance, Math.abs(b) * 0.005);

export interface FactCheck {
  property: PropertyData;
  /** Correcciones aplicadas, legibles para avisos y run.json. */
  corrections: string[];
  /** Ciudad que dio la IA si se corrigió o eliminó (para arreglarla también en los textos). */
  wrongLocation: string | null;
}

export function verifyFacts(ai: PropertyData, note: string): FactCheck {
  const parsed = parsePropertyInfo(note);
  const candidates = noteCandidates(note);
  const corrections: string[] = [];
  const property: PropertyData = { ...ai };
  const labels = { price: 'precio', area_m2: 'm²', rooms: 'habitaciones', bathrooms: 'baños' } as const;

  for (const key of ['price', 'area_m2', 'rooms', 'bathrooms'] as const) {
    const value = ai[key];
    const list = candidates[key];
    const tolerance = key === 'area_m2' ? 0.5 : key === 'price' ? 1 : 0;
    if (value !== null && list.some((n) => close(value, n, tolerance))) continue;
    const fromNote = parsed[key];
    if (value === null) {
      if (fromNote !== null) {
        property[key] = fromNote;
        corrections.push(`${labels[key]}: la IA no lo dio, se toma de la nota (${fromNote})`);
      }
      continue;
    }
    property[key] = fromNote;
    corrections.push(
      fromNote !== null
        ? `${labels[key]}: la IA dio ${value} y la nota dice ${fromNote}; se usa el de la nota`
        : `${labels[key]}: la IA dio ${value} pero la nota no lo menciona; se elimina`,
    );
  }

  let wrongLocation: string | null = null;
  // La ubicación se compara por partes: "Vilanova i la Geltrú, Barcelona" cuadra con una nota que dice
  // "Vilanova i la Geltrú (Barcelona)". Solo cuenta como error si la ciudad principal no está en la nota;
  // si sobra una parte (p. ej. una provincia que la nota no menciona), se quita esa parte.
  const locationParts = (ai.location ?? '').split(/[,()/·;]|\s[-–]\s/).map((s) => s.trim()).filter(Boolean);
  const inNote = locationParts.filter((part) => fold(note).includes(fold(part)));
  if (ai.location && inNote.length && inNote.length < locationParts.length && fold(note).includes(fold(locationParts[0]))) {
    property.location = inNote.join(', ');
  } else if (ai.location && !fold(note).includes(fold(locationParts[0] ?? ai.location))) {
    wrongLocation = ai.location;
    property.location = parsed.location;
    corrections.push(
      parsed.location
        ? `ubicación: la IA dio "${ai.location}" y la nota dice "${parsed.location}"; se usa la de la nota`
        : `ubicación: la IA dio "${ai.location}" pero la nota no la menciona; se elimina`,
    );
  } else if (!ai.location && parsed.location) {
    property.location = parsed.location;
  }

  if (parsed.operation && ai.operation && fold(ai.operation) !== parsed.operation) {
    corrections.push(`operación: la IA dio "${ai.operation}" y la nota indica "${parsed.operation}"; se usa la de la nota`);
    property.operation = parsed.operation;
  }

  return { property, corrections, wrongLocation };
}

/**
 * Cifras con unidad dentro de un texto que contradicen los datos verificados ("4 hab" con 3, "120 m²"
 * con 110). Devuelve la lista de discrepancias (vacía si el texto es coherente).
 */
export function figureMismatches(text: string, p: PropertyData): string[] {
  if (!text) return [];
  const out: string[] = [];
  const check = (re: RegExp, expected: number | null, label: string, tolerance = 0) => {
    for (const m of text.matchAll(re)) {
      const n = parseSpanishNumber(m[1]);
      if (n !== null && (expected === null || !close(n, expected, tolerance))) out.push(`${m[0].trim()} (${label}: ${expected ?? 'sin dato'})`);
    }
  };
  check(countRe(ROOM_NOUNS, 'giu'), p.rooms, 'habitaciones');
  check(countRe(BATH_NOUNS, 'giu'), p.bathrooms, 'baños');
  check(new RegExp(AREA_RE.source, 'gi'), p.area_m2, 'm²', 0.5);
  for (const re of PRICE_RES) {
    for (const m of text.matchAll(new RegExp(re.source, 'gi'))) {
      const n = priceFrom(m);
      if (n !== null && (p.price === null || !close(n, p.price, 1))) out.push(`${m[0].trim()} (precio: ${p.price ?? 'sin dato'})`);
    }
  }
  return out;
}

/** Sustituye la ciudad equivocada por la verificada (o la quita con su preposición si no hay ninguna). */
export function replaceLocation(text: string, wrong: string | null, right: string | null): string {
  if (!text || !wrong) return text;
  const escaped = wrong.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<!\\p{L})${escaped}(?!\\p{L})`, 'giu');
  if (!re.test(text)) return text;
  if (right) return text.replace(re, right);
  return text
    .replace(new RegExp(`\\s*(?:en|de|desde)\\s+${escaped}(?!\\p{L})`, 'giu'), '')
    .replace(re, '')
    .replace(/\s*·\s*·\s*/g, ' · ')
    .replace(/^\s*·\s*|\s*·\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
