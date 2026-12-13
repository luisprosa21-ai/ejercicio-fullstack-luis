import { FPS } from '../remotion/timeline';
import type { ReelClip, ReelProps, ReelTransition, TemplateId } from '../remotion/types';
import { applyEndCardToggles, cleanText, TEXT_MAX, type EndCardText, type EndCardToggles } from './endcard';
import { getStyle, manualArtDirection, type ArtClip, type SanitizedClip, type VisualStyleId } from './styles';

/**
 * Traducción del plan editorial a las props de la composición de Remotion. La usan el render en
 * servidor (src/remotion.service.ts) y la vista previa del editor (preview/), así que el visor muestra
 * las mismas plantillas, textos, transiciones y tarjeta final que el MP4. Sin dependencias de Node.
 */

/** bold_showcase no tiene plantilla propia en Remotion: usa la de urban_dynamic. */
export function templateFor(style: VisualStyleId): TemplateId {
  if (style === 'bold_showcase') return 'urban_dynamic';
  return style;
}

export function transitionFor(template: TemplateId, transition: SanitizedClip['transition_in']): ReelTransition {
  if (transition === 'cut') return 'cut';
  if (template === 'urban_dynamic') return 'slide';
  // warm_minimal: sin wipes; cualquier transición animada es un fundido corto.
  return 'fade';
}

/** El primer clip lleva el hook; el resto, su título (o el subtítulo si no hay título). */
export function clipTexts(clip: Pick<SanitizedClip, 'caption' | 'subtitle_detail'>, index: number, hookTitle: string): { title: string; subtitle: string } {
  return {
    title: index === 0 ? hookTitle : clip.caption || clip.subtitle_detail,
    subtitle: index === 0 || clip.caption ? clip.subtitle_detail : '',
  };
}

/** Fotogramas de un clip: los mismos que el preprocesado de FFmpeg (-frames:v). */
export function clipFrames(clip: Pick<SanitizedClip, 'start_sec' | 'end_sec'>): number {
  return Math.max(1, Math.round((clip.end_sec - clip.start_sec) * FPS));
}

/** Clip cuyo fotograma central sirve de fondo de la tarjeta final (el primer hero después del hook). */
export function endCardBackgroundClip<T extends { importance: string }>(clips: T[]): number {
  const hero = clips.findIndex((c, i) => i > 0 && c.importance === 'hero');
  return hero > 0 ? hero : 0;
}

export interface PreviewInput {
  plan: {
    visual_style: string;
    hook_variant: string;
    music_mood: string;
    hook_title: string;
    clips: ArtClip[];
    end_card: EndCardText;
    property: { price: number | null; location: string | null };
  };
  toggles: EndCardToggles;
  brand: {
    agencyName: string;
    /** Color de acento elegido en el editor (las plantillas lo usan como primaryColor). */
    primaryColor: string;
    accentColor: string;
    logoUrl: string | null;
    watermark: boolean;
  };
  musicUrl: string | null;
  /** Fuentes propias de la agencia para el estilo elegido (null = las de la plantilla). */
  fonts: { titleUrl: string | null; bodyUrl: string | null };
  source: {
    url: string;
    vertical: boolean;
    /** Miniatura del bruto en el segundo t (/api/frame/:jobId?t=). */
    frameUrl: (t: number) => string;
  };
}

/** Props del <Player> a partir del estado del editor: misma dirección de arte manual que /api/render. */
export function buildPreviewProps(input: PreviewInput): ReelProps {
  const { plan } = input;
  const style = getStyle(plan.visual_style);
  const template = templateFor(style.id);
  const art = manualArtDirection(plan, plan.clips);
  const hookTitle = cleanText(plan.hook_title, TEXT_MAX.hook);
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const clips: ReelClip[] = art.clips.map((clip, i) => ({
    src: '',
    preview: {
      url: input.source.url,
      startSec: clip.start_sec,
      vertical: input.source.vertical,
      posterUrl: input.source.frameUrl(r1((clip.start_sec + clip.end_sec) / 2)),
    },
    durationInFrames: clipFrames(clip),
    importance: clip.importance,
    transitionIn: transitionFor(template, clip.transition_in),
    layout: clip.text_layout,
    animation: clip.text_animation,
    ...clipTexts({ caption: cleanText(clip.caption, TEXT_MAX.caption), subtitle_detail: cleanText(clip.subtitle_detail, TEXT_MAX.subtitle) }, i, hookTitle),
  }));
  const endCard = applyEndCardToggles(plan.end_card, plan.property, input.toggles);
  const bg = art.clips[endCardBackgroundClip(art.clips)];
  return {
    visualStyle: template,
    hookVariant: art.hook_variant,
    clips,
    brandConfig: {
      agencyName: input.brand.agencyName,
      primaryColor: input.brand.primaryColor,
      accentColor: input.brand.accentColor,
      logoUrl: input.brand.logoUrl,
      watermark: input.brand.watermark,
      // Como en /api/render: el CTA editado manda.
      ctaText: null,
      showPrice: input.toggles.showPrice,
    },
    musicUrl: input.musicUrl,
    fonts: input.fonts,
    endCard: {
      headline: endCard.headline,
      detailsLine: endCard.details_line,
      cta: endCard.cta,
      backgroundUrl: bg ? input.source.frameUrl(r1((bg.start_sec + bg.end_sec) / 2)) : null,
    },
  };
}
