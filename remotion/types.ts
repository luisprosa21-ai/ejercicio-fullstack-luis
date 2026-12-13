/** Tipos compartidos entre el backend (que genera las props) y las plantillas de Remotion. */

export type TemplateId = 'editorial_luxury' | 'urban_dynamic' | 'warm_minimal';
export type ReelTransition = 'cut' | 'fade' | 'slide' | 'wipe';
export type ReelLayout = 'center_bold' | 'lower_third_left' | 'top_badge' | 'clean_no_text';
export type ReelAnimation = 'fade_in' | 'slide_up' | 'staggered';
export type ReelHookVariant = 'full_centered' | 'clean_reveal_side' | 'quick_flash';

export type ReelClip = {
  /** URL http(s) del clip ya recortado a 1080x1920 (vacío = placeholder, útil en Studio). */
  src: string;
  durationInFrames: number;
  importance: 'hero' | 'standard';
  /** Cómo entra el clip; el primero se ignora. */
  transitionIn: ReelTransition;
  layout: ReelLayout;
  animation: ReelAnimation;
  title: string;
  subtitle: string;
};

export type ReelBrand = {
  agencyName: string;
  /** #RRGGBB */
  primaryColor: string;
  /** #RRGGBB */
  accentColor: string;
  logoUrl: string | null;
  ctaText: string | null;
  showPrice: boolean;
  /** false: el logo solo aparece en la end card (sin marca de agua en los clips). */
  watermark?: boolean;
};

export type ReelProps = {
  visualStyle: TemplateId;
  hookVariant: ReelHookVariant;
  clips: ReelClip[];
  brandConfig: ReelBrand;
  musicUrl: string | null;
  /** Fuentes propias de la agencia; null = tipografía de la familia visual (remotion/fonts.ts). */
  fonts: { titleUrl: string | null; bodyUrl: string | null };
  endCard: {
    headline: string;
    detailsLine: string;
    cta: string;
    /** Fotograma del vídeo (clip hero) para el fondo desenfocado; null = degradado oscuro. */
    backgroundUrl?: string | null;
  };
};
