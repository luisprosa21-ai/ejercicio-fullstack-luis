import { mentionsPrice } from './copy';
import { replaceLocation } from './facts';

/**
 * Reglas del editor que comparten el servidor (/api/render) y la vista previa del navegador
 * (preview/): funciones puras, sin Node, para que lo que se ve en el visor sea lo que se renderiza.
 */

/** Longitudes máximas de los textos editables. */
export const TEXT_MAX = { hook: 80, caption: 80, subtitle: 60, room: 40, headline: 80, details: 160, cta: 60 } as const;

/** Texto del editor: sin caracteres de control ni etiquetas, espacios normalizados y longitud acotada. */
export function cleanText(value: unknown, max: number): string {
  return String(value ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u001F\u007F​-‏‪-‮⁠-⁤﻿]/g, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export interface EndCardText {
  headline: string;
  details_line: string;
  cta: string;
}

export interface EndCardToggles {
  /** Ya resuelto: precio visible solo si brand.json lo permite y la nota trae un precio válido. */
  showPrice: boolean;
  showLocation: boolean;
  showArea: boolean;
  showCta: boolean;
}

/** Aplica los conmutadores de la tarjeta final (precio, ubicación, m² y CTA) al texto editado. */
export function applyEndCardToggles(
  text: EndCardText,
  property: { price: number | null; location: string | null },
  toggles: EndCardToggles,
): EndCardText {
  let details = cleanText(text.details_line, TEXT_MAX.details);
  let headline = cleanText(text.headline, TEXT_MAX.headline);
  const parts = (s: string) => s.split('·').map((x) => x.trim()).filter(Boolean);
  if (!toggles.showPrice) details = parts(details).filter((x) => !mentionsPrice(x, property.price)).join(' · ');
  if (!toggles.showArea) details = parts(details).filter((x) => !/\d\s*(m²|m2|metros)/i.test(x)).join(' · ');
  if (!toggles.showLocation && property.location) {
    // "Vilanova i la Geltrú, Barcelona": se quita la ubicación completa y cada una de sus partes.
    const names = [property.location, ...property.location.split(/[,(/)]/)].map((x) => x.trim()).filter((x) => x.length > 2);
    for (const name of names) {
      details = replaceLocation(details, name, null);
      headline = replaceLocation(headline, name, null);
    }
  }
  const cta = toggles.showCta ? cleanText(text.cta, TEXT_MAX.cta) : '';
  return { headline, details_line: details, cta };
}
