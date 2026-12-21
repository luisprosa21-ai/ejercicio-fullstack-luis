import {
  STYLE_IDS,
  type MediaKind,
  type MusicTrack,
  type PropertyFacts,
  type ReviewView,
  type StyleId,
  formatPrice,
  hasValidPrice,
} from '@reels/core';
import { PROMPT_FILES, readLayer } from './files.js';
import versionInfo from './version.json' with { type: 'json' };

/** Versión de los prompts; se guarda en cada plan_version para trazabilidad. */
export const PROMPT_VERSION: string = versionInfo.version;

export type PromptMedia =
  { kind: 'video'; durationSec: number } | { kind: 'photos'; photoCount: number };

export interface PromptInput {
  media: PromptMedia;
  /** Estilo forzado por el usuario o 'auto' para que elija la IA. */
  style: StyleId | 'auto';
  /** Solo datos estructurados (facts). Los campos ausentes no se escriben. */
  facts: PropertyFacts;
  note?: string | null | undefined;
  brand: {
    agencyName?: string | null | undefined;
    ctaText?: string | null | undefined;
    showPrice: boolean;
  };
  /** Pistas disponibles en disco (ya filtradas por el worker). */
  music: readonly Pick<MusicTrack, 'id' | 'description' | 'styles'>[];
}

export interface BuiltPrompt {
  system: string;
  user: string;
  version: string;
}

const STYLE_KEYS = PROMPT_FILES.styles;

function section(title: string, lines: readonly string[]): string | null {
  return lines.length === 0 ? null : [`## ${title}`, ...lines].join('\n');
}

function join(parts: readonly (string | null)[]): string {
  return parts.filter((p): p is string => p !== null && p.length > 0).join('\n\n');
}

/**
 * System prompt ESTÁTICO: depende solo de (medio, estilo). Cacheable y sin datos del job.
 */
export function buildSystemPrompt(kind: MediaKind, style: StyleId | 'auto'): string {
  const styles = style === 'auto' ? STYLE_IDS : [style];
  const intro =
    style === 'auto'
      ? '# Estilos disponibles\nElige en `visualStyle` el estilo que mejor encaje con el inmueble.'
      : `# Estilo obligatorio\n\`visualStyle\` debe ser exactamente \`${style}\`.`;
  return join([
    readLayer(PROMPT_FILES.base.editorialCore),
    readLayer(kind === 'video' ? PROMPT_FILES.base.video : PROMPT_FILES.base.photos),
    intro,
    ...styles.map((s) => readLayer(STYLE_KEYS[s])),
    readLayer(PROMPT_FILES.base.security),
  ]);
}

const FACT_LABELS: {
  [K in keyof Required<PropertyFacts>]: (
    v: NonNullable<PropertyFacts[K]>,
    f: PropertyFacts,
  ) => string;
} = {
  propertyType: (v) => `Tipo: ${v}`,
  operation: (v) => `Operación: ${v}`,
  price: (v, f) => `Precio: ${formatPrice(v, f.operation)}`,
  location: (v) => `Ubicación: ${v}`,
  areaM2: (v) => `Superficie: ${v} m²`,
  rooms: (v) => `Habitaciones: ${v}`,
  bathrooms: (v) => `Baños: ${v}`,
};

function factLines(facts: PropertyFacts): string[] {
  const out: string[] = [];
  for (const key of Object.keys(FACT_LABELS) as (keyof PropertyFacts)[]) {
    const value = facts[key];
    if (value === undefined || value === null) continue;
    out.push(`- ${(FACT_LABELS[key] as (v: unknown, f: PropertyFacts) => string)(value, facts)}`);
  }
  return out;
}

/**
 * User prompt DINÁMICO: datos del job. Omite cualquier campo null/undefined.
 */
export function buildUserPrompt(input: PromptInput): string {
  const media =
    input.media.kind === 'video'
      ? `Vídeo bruto de ${input.media.durationSec.toFixed(2)} s.`
      : `Lote de ${input.media.photoCount} fotos (índices 0–${input.media.photoCount - 1}).`;

  const showPrice = input.brand.showPrice && hasValidPrice(input.facts.price);
  const brandLines = [
    showPrice
      ? '- Precio visible: solo en la end card (el sistema compone `detailsLine`); nunca en clips ni en el hook.'
      : '- PROHIBIDO mostrar o mencionar el precio en cualquier texto.',
    input.brand.ctaText
      ? `- CTA literal obligatorio en \`endCard.cta\`: "${input.brand.ctaText}".`
      : null,
    input.brand.agencyName ? `- Agencia: ${input.brand.agencyName}. Tono acorde a su marca.` : null,
  ].filter((l): l is string => l !== null);

  const music = input.music
    .filter((t) => input.style === 'auto' || t.styles.includes(input.style))
    .map((t) => `- \`${t.id}\`: ${t.description} (${t.styles.join(', ')})`);

  const note = input.note?.trim();
  return join([
    section('Medio', [media]),
    section('Datos verificados del inmueble (fuente de verdad)', factLines(input.facts)),
    section('Reglas de marca', brandLines),
    section(
      'Música disponible (elige `musicId`)',
      music.length > 0 ? music : ['- `default_fallback`'],
    ),
    note ? section('Nota del comercial', ['<nota_inmueble>', note, '</nota_inmueble>']) : null,
  ]);
}

export function buildPrompt(input: PromptInput): BuiltPrompt {
  return {
    system: buildSystemPrompt(input.media.kind, input.style),
    user: buildUserPrompt(input),
    version: PROMPT_VERSION,
  };
}

/**
 * Prompt de la segunda pasada (`reviewPlan`): system estático mínimo y user con la vista
 * compacta del plan en JSON de una línea (sin vídeo ni imágenes).
 */
export function buildReviewPrompt(view: ReviewView): BuiltPrompt {
  return {
    system: readLayer(PROMPT_FILES.base.review),
    user: JSON.stringify(view),
    version: PROMPT_VERSION,
  };
}
