import type { ReelProps } from './types';

/**
 * Props de ejemplo para `npm run studio`: clips vacíos (se pintan como placeholder) para poder
 * revisar plantillas, textos y end card sin vídeo. Para abrir el último reel generado: `npm run studio:last`.
 */
export const defaultProps: ReelProps = {
  visualStyle: 'editorial_luxury',
  hookVariant: 'full_centered',
  musicUrl: null,
  fonts: { titleUrl: null, bodyUrl: null },
  brandConfig: {
    agencyName: 'Inmobiliaria Ejemplo',
    primaryColor: '#1A365D',
    accentColor: '#F5C200',
    logoUrl: null,
    ctaText: 'Escríbenos para agendar tu visita',
    showPrice: true,
  },
  clips: [
    { src: '', durationInFrames: 90, importance: 'hero', transitionIn: 'cut', layout: 'center_bold', animation: 'fade_in', title: 'El Mediterráneo desde casa', subtitle: 'Marbella' },
    { src: '', durationInFrames: 84, importance: 'standard', transitionIn: 'fade', layout: 'lower_third_left', animation: 'slide_up', title: 'Luz de mañana', subtitle: '3 hab. · 110 m²' },
    { src: '', durationInFrames: 90, importance: 'hero', transitionIn: 'fade', layout: 'clean_no_text', animation: 'fade_in', title: '', subtitle: '' },
    { src: '', durationInFrames: 81, importance: 'standard', transitionIn: 'cut', layout: 'top_badge', animation: 'staggered', title: 'Cocinar mirando al salón', subtitle: 'Isla central' },
    { src: '', durationInFrames: 105, importance: 'hero', transitionIn: 'fade', layout: 'lower_third_left', animation: 'staggered', title: 'Agua y horizonte', subtitle: 'Orientación sur' },
  ],
  endCard: {
    headline: 'Tu nuevo hogar en Marbella',
    detailsLine: '450.000 € · 3 hab · 2 baños · 110 m²',
    cta: 'Pide información',
    backgroundUrl: null,
  },
};
