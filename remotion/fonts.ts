import { staticFile } from 'remotion';
import type { TemplateId } from './types';

/**
 * Tipografía por familia visual, autoalojada en public/fonts (OFL, subconjunto latino con €, ², ·):
 * funciona sin red en Studio y en el render, a diferencia de cargar Google Fonts en cada fotograma.
 * Las fuentes propias de una agencia (props.fonts.titleUrl/bodyUrl) siguen teniendo prioridad.
 */
export type FontSpec = { file: string; weight: number; family: string };

export const STYLE_FONTS: Record<TemplateId, { title: FontSpec; body: FontSpec }> = {
  warm_minimal: {
    title: { file: 'cormorant-garamond-600.woff2', weight: 600, family: 'Cormorant Garamond' },
    body: { file: 'dm-sans-400.woff2', weight: 400, family: 'DM Sans' },
  },
  urban_dynamic: {
    title: { file: 'montserrat-800.woff2', weight: 800, family: 'Montserrat' },
    body: { file: 'inter-500.woff2', weight: 500, family: 'Inter' },
  },
  editorial_luxury: {
    title: { file: 'playfair-display-600.woff2', weight: 600, family: 'Playfair Display' },
    body: { file: 'plus-jakarta-sans-400.woff2', weight: 400, family: 'Plus Jakarta Sans' },
  },
};

export function fontUrlsFor(style: TemplateId, overrides: { titleUrl: string | null; bodyUrl: string | null }): { title: string; body: string } {
  const spec = STYLE_FONTS[style] ?? STYLE_FONTS.warm_minimal;
  return {
    title: overrides.titleUrl || staticFile(`fonts/${spec.title.file}`),
    body: overrides.bodyUrl || staticFile(`fonts/${spec.body.file}`),
  };
}
