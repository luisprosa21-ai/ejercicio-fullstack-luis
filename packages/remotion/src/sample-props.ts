import type { ReelProps } from '@reels/core';
import { DEFAULT_BRAND_KIT, STYLES, resolveBrand } from '@reels/core';

function swatch(a: string, b: string, label: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="1080" height="1920" fill="url(#g)"/><text x="540" y="980" font-size="64" fill="rgba(255,255,255,0.35)" text-anchor="middle" font-family="sans-serif">${label}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/** Props de ejemplo autocontenidas (Remotion Studio y tests de render sin assets). */
export const SAMPLE_PROPS: ReelProps = {
  visualStyle: 'warm_minimal',
  hookVariant: 'full_centered',
  brand: resolveBrand(DEFAULT_BRAND_KIT, STYLES.warm_minimal, null),
  clips: [
    {
      kind: 'photo',
      src: swatch('#C98B5A', '#3B2A20', 'salón'),
      kenBurns: 'zoom_in',
      durationInFrames: 75,
      transitionInFrames: 0,
      transitionIn: 'cut',
      importance: 'hero',
      layout: 'lower_third_left',
      animation: 'fade_in',
      title: 'Luz todo el día',
      subtitle: 'Salón orientado al sur',
    },
    {
      kind: 'photo',
      src: swatch('#7FA7A1', '#20302E', 'cocina'),
      kenBurns: 'pan_left',
      durationInFrames: 75,
      transitionInFrames: 9,
      transitionIn: 'fade',
      importance: 'standard',
      layout: 'center_bold',
      animation: 'slide_up',
      title: 'Cocina abierta',
      subtitle: '',
    },
    {
      kind: 'photo',
      src: swatch('#D9C7A7', '#5A4632', 'terraza'),
      kenBurns: 'zoom_out',
      durationInFrames: 90,
      transitionInFrames: 9,
      transitionIn: 'fade',
      importance: 'hero',
      layout: 'clean_no_text',
      animation: 'fade_in',
      title: 'Terraza',
      subtitle: '',
    },
  ],
  musicSrc: null,
  endCard: {
    headline: 'Piso en Valencia',
    detailsLine: '3 hab · 2 baños · 95 m² · 245.000 €',
    cta: 'Pide información por DM',
    backgroundSrc: null,
    transitionInFrames: 9,
  },
};
