import type { ResolvedBrand, StyleSpec } from '@reels/core';
import { STYLES } from '@reels/core';
import { fontFamilyCss } from './fonts.js';

/** Parámetros tipográficos y de composición propios de cada plantilla. */
export interface TemplateTheme {
  style: StyleSpec;
  brand: ResolvedBrand;
  titleFont: string;
  bodyFont: string;
  titleWeight: number;
  /** Calibrado de fitTwoLines para la fuente de título. */
  title: { base: number; min: number; charEm: number; nonCenter: number };
  subtitleSize: number;
  letterSpacing: string;
  endCardAlign: 'center' | 'left';
}

export function makeTheme(
  brand: ResolvedBrand,
  styleId: keyof typeof STYLES,
  overrides: Omit<TemplateTheme, 'style' | 'brand' | 'titleFont' | 'bodyFont'>,
): TemplateTheme {
  return {
    style: STYLES[styleId],
    brand,
    titleFont: fontFamilyCss(brand.fonts.title),
    bodyFont: fontFamilyCss(brand.fonts.body),
    ...overrides,
  };
}

export const STRONG_TEXT_SHADOW = '0 2px 6px rgba(0,0,0,0.55), 0 8px 28px rgba(0,0,0,0.35)';
