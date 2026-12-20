import archivo500 from '@fontsource/archivo/files/archivo-latin-500-normal.woff2';
import archivoBlack400 from '@fontsource/archivo-black/files/archivo-black-latin-400-normal.woff2';
import cormorant600 from '@fontsource/cormorant-garamond/files/cormorant-garamond-latin-600-normal.woff2';
import dmSans400 from '@fontsource/dm-sans/files/dm-sans-latin-400-normal.woff2';
import dmSans500 from '@fontsource/dm-sans/files/dm-sans-latin-500-normal.woff2';
import inter500 from '@fontsource/inter/files/inter-latin-500-normal.woff2';
import montserrat800 from '@fontsource/montserrat/files/montserrat-latin-800-normal.woff2';
import playfair600 from '@fontsource/playfair-display/files/playfair-display-latin-600-normal.woff2';
import jakarta400 from '@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-400-normal.woff2';
import jakarta600 from '@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-600-normal.woff2';
import { loadFont } from '@remotion/fonts';
import type { FontFamily } from '@reels/core';

/**
 * Fuentes autoalojadas (woff2 OFL empaquetados por @fontsource): render determinista
 * y sin red. Solo los pesos que usan las plantillas, para evitar negritas sintéticas.
 */
const FILES: Record<FontFamily, readonly { url: string; weight: string }[]> = {
  'Playfair Display': [{ url: playfair600, weight: '600' }],
  'Plus Jakarta Sans': [
    { url: jakarta400, weight: '400' },
    { url: jakarta600, weight: '600' },
  ],
  Montserrat: [{ url: montserrat800, weight: '800' }],
  Inter: [{ url: inter500, weight: '500' }],
  'Cormorant Garamond': [{ url: cormorant600, weight: '600' }],
  'DM Sans': [
    { url: dmSans400, weight: '400' },
    { url: dmSans500, weight: '500' },
  ],
  'Archivo Black': [{ url: archivoBlack400, weight: '400' }],
  Archivo: [{ url: archivo500, weight: '500' }],
};

const loaded = new Set<FontFamily>();

/** Registra (una sola vez) una familia y devuelve su `font-family` CSS con fallback. */
export function fontFamilyCss(family: FontFamily): string {
  if (!loaded.has(family)) {
    loaded.add(family);
    for (const f of FILES[family]) {
      void loadFont({ family, url: f.url, weight: f.weight, format: 'woff2' });
    }
  }
  return `"${family}", sans-serif`;
}
