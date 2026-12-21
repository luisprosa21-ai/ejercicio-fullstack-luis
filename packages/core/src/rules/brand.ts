import type { BrandKit } from '../schemas/brand-kit.js';
import type { ResolvedBrand } from '../schemas/reel-props.js';
import type { StyleSpec } from '../styles.js';

/** Aplica los tokens del BrandKit sobre los valores por defecto del estilo. */
export function resolveBrand(
  kit: BrandKit,
  style: StyleSpec,
  logoSrc: string | null,
): ResolvedBrand {
  return {
    name: kit.name,
    primaryColor: kit.primaryColor,
    accentColor: kit.accentColor,
    surfaceColor: kit.surfaceColor,
    textOnAccent: kit.textOnAccent,
    fonts: kit.fonts ?? style.defaultFonts,
    labelStyle: kit.labelStyle ?? style.defaultLabelStyle,
    logoSrc,
    watermark: kit.watermark,
  };
}
