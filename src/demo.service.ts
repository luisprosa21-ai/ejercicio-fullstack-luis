import { buildDetailsLine, type PropertyData, type ReelPlan } from './openai.service';
import { tracksForStyle } from './config/musicCatalog';
import { STYLES, sanitizeArtDirection, type HookVariant, type VisualStyleId } from './styles';

/**
 * Modo demo: genera un plan de edición sin IA para probar el pipeline de FFmpeg y la UI sin API key.
 * Los datos salen de la nota con expresiones regulares y los clips se reparten uniformemente,
 * así que no hay selección inteligente de planos ni detección visual.
 */

const NUMBER_WORDS: Record<string, number> = {
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
};

const TYPES = ['ático', 'atico', 'dúplex', 'duplex', 'piso', 'chalet', 'adosado', 'villa', 'casa', 'apartamento', 'estudio', 'loft', 'bajo', 'local', 'oficina', 'nave', 'finca'];

const DEMO_CAPTIONS = [
  'Descubre cada rincón',
  'Espacios llenos de luz',
  'Zona de día amplia',
  'Cocina para disfrutar',
  'Descanso asegurado',
  'Detalles que enamoran',
  'Listo para entrar',
];

function parseSpanishNumber(raw: string): number | null {
  const token = raw.trim().toLowerCase();
  if (NUMBER_WORDS[token] !== undefined) return NUMBER_WORDS[token];
  const n = Number(token.replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function countBefore(text: string, nouns: string): number | null {
  const m = text.match(new RegExp(`(?<!\\p{L})(\\d+|${Object.keys(NUMBER_WORDS).join('|')})\\s*(?:${nouns})`, 'iu'));
  return m ? parseSpanishNumber(m[1]) : null;
}

export function parsePropertyInfo(info: string): PropertyData {
  const text = info.replace(/\s+/g, ' ');
  const lower = text.toLowerCase();

  let price: number | null = null;
  const priceMatch =
    text.match(/(\d{1,3}(?:[.\s]\d{3})+|\d+(?:[.,]\d+)?)\s*(k|mil|m|millones?|mill[oó]n)?\s*(?:€|eur\b|euros)/i) ??
    text.match(/€\s*(\d{1,3}(?:[.\s]\d{3})+|\d+(?:[.,]\d+)?)\s*(k|mil|m)?/i);
  if (priceMatch) {
    const base = parseSpanishNumber(priceMatch[1]);
    const unit = (priceMatch[2] ?? '').toLowerCase();
    const factor = unit === 'k' || unit === 'mil' ? 1_000 : unit.startsWith('m') ? 1_000_000 : 1;
    price = base === null ? null : Math.round(base * factor);
  }

  const areaMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:m2|m²|mts|metros)/i);
  // \b de JS no reconoce letras acentuadas ("Ático"): se usan lookarounds Unicode.
  const typeWord = TYPES.find((t) => new RegExp(`(?<!\\p{L})${t}(?!\\p{L})`, 'iu').test(lower));
  const locationMatch = text.match(/(?<!\p{L})en\s+(\p{Lu}[\p{L}'-]+(?:\s+(?:(?:de|del|la|las|los)\s+)*\p{Lu}[\p{L}'-]+)*)/u);

  return {
    type: typeWord ? typeWord.charAt(0).toUpperCase() + typeWord.slice(1) : null,
    operation: /alquil|renta/.test(lower) ? 'alquiler' : /traspas/.test(lower) ? 'traspaso' : /vend|venta/.test(lower) ? 'venta' : null,
    price,
    location: locationMatch ? locationMatch[1] : null,
    area_m2: areaMatch ? parseSpanishNumber(areaMatch[1]) : null,
    rooms: countBefore(text, 'hab|habitaciones|habitación|dormitorios?|dorm'),
    bathrooms: countBefore(text, 'baños?|aseos?'),
  };
}

/** Familia estética por reglas simples sobre la nota (el modo con IA la decide gpt-5.4 viendo el vídeo). */
export function pickDemoStyle(info: string, property: PropertyData): VisualStyleId {
  const lower = info.toLowerCase();
  if (/reform|inversi|oportunidad|rentabilidad|a reformar|para entrar/.test(lower)) return 'bold_showcase';
  if (property.operation === 'alquiler' || /estudio|loft|joven|estudiantes/.test(lower)) return 'urban_dynamic';
  if (/ático|atico|chalet|villa|lujo|exclusiv|piscina privada|primera línea/.test(lower) || (property.price ?? 0) >= 600_000)
    return 'editorial_luxury';
  return 'warm_minimal';
}

function demoSubtitle(i: number, p: PropertyData): string {
  const fmt = new Intl.NumberFormat('es-ES');
  const options = [
    p.rooms !== null && p.area_m2 !== null ? `${p.rooms} hab. · ${fmt.format(p.area_m2)} m²` : null,
    p.location,
    p.bathrooms !== null ? `${p.bathrooms} ${p.bathrooms === 1 ? 'baño' : 'baños'}` : null,
  ].filter((x): x is string => Boolean(x));
  return options.length ? options[i % options.length] : '';
}

export function buildDemoPlan(propertyInfo: string, videoDuration: number): ReelPlan {
  const property = parsePropertyInfo(propertyInfo);
  const style = STYLES[pickDemoStyle(propertyInfo, property)];

  // Patrón hero/standard hasta ~28 s (objetivo 25–38 s), repartido uniformemente por el vídeo
  // ignorando el 5% inicial y final, donde suelen estar los arranques y paradas de grabación.
  const pattern: Array<'hero' | 'standard'> = ['hero', 'standard', 'standard', 'hero', 'standard', 'standard', 'hero', 'standard', 'standard', 'hero'];
  // Duraciones dentro de los límites estrictos de la familia (el render los vuelve a imponer).
  const limits = style.clipDuration;
  const lengthOf = (imp: 'hero' | 'standard') => (imp === 'hero' ? limits.max : Math.round(((limits.min + limits.max) / 2) * 100) / 100);
  const start = videoDuration * 0.05;
  const usable = videoDuration * 0.9;
  const chosen: Array<'hero' | 'standard'> = [];
  let planned = 0;
  for (const imp of pattern) {
    if (planned + lengthOf(imp) > Math.min(28, usable)) break;
    chosen.push(imp);
    planned += lengthOf(imp);
  }
  if (!chosen.length) chosen.push('standard');
  const slot = usable / chosen.length;
  const hookVariants: HookVariant[] = ['full_centered', 'clean_reveal_side', 'quick_flash'];
  const clips = chosen.map((importance, i) => {
    const len = Math.min(lengthOf(importance), slot);
    const s = start + i * slot + (slot - len) / 2;
    return {
      start_sec: Math.round(s * 100) / 100,
      end_sec: Math.round((s + len) * 100) / 100,
      importance,
      caption: DEMO_CAPTIONS[i % DEMO_CAPTIONS.length],
      subtitle_detail: i % 2 === 1 ? demoSubtitle(i, property) : '',
      // Sin visión no se sabe si dos clips son la misma estancia: se alterna xfade y corte.
      transition_in: i % 3 === 2 ? 'cut' : style.defaultTransition,
      text_layout: style.layoutCycle[i % style.layoutCycle.length],
      text_animation: style.defaultAnimation,
    };
  });

  const art = sanitizeArtDirection(
    {
      visual_style: style.id,
      hook_variant: hookVariants[propertyInfo.length % hookVariants.length],
      music_mood: style.defaultMood,
    },
    clips,
  );
  const headline = [property.type, property.location ? `en ${property.location}` : null].filter(Boolean).join(' ');
  return {
    property,
    visual_highlights: [],
    ...art,
    // Sin IA: la primera pista disponible del estilo (resolveMusicFile cae al fallback si no hay ninguna).
    selected_music_id: tracksForStyle(style.id)[0]?.id ?? '',
    music_reason: 'Modo demo: primera pista del catálogo para este estilo.',
    hook_title: headline || 'Descubre este inmueble',
    end_card: {
      headline: headline || 'Tu próximo hogar',
      details_line: buildDetailsLine(property),
      cta: 'Pide información por DM',
    },
  };
}
