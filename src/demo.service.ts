import { buildDetailsLine, type PropertyData, type ReelPlan } from './openai.service';
import { parsePropertyInfo } from './facts';
import { tracksForStyle } from './config/musicCatalog';
import { STYLES, sanitizeArtDirection, type HookVariant, type VisualStyleId } from './styles';

/**
 * Modo demo: genera un plan de edición sin IA para probar el pipeline de FFmpeg y la UI sin API key.
 * Los datos salen de la nota con expresiones regulares y los clips se reparten uniformemente,
 * así que no hay selección inteligente de planos ni detección visual.
 */

const DEMO_CAPTIONS = [
  'Descubre cada rincón',
  'Espacios llenos de luz',
  'Zona de día amplia',
  'Cocina para disfrutar',
  'Descanso asegurado',
  'Detalles que enamoran',
  'Listo para entrar',
];

/** La extracción de datos de la nota vive en facts.ts (también la usa el contraste de cifras). */
export { parsePropertyInfo } from './facts';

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
