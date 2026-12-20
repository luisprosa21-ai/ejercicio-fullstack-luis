import type {
  FontFamily,
  LabelStyle,
  StyleId,
  TextAnimation,
  TextLayout,
  Transition,
} from './vocab.js';

export interface GradeSpec {
  contrast: number;
  brightness: number;
  saturation: number;
}

/** Contrato de un estilo visual: reglas editoriales + tokens visuales por defecto. */
export interface StyleSpec {
  id: StyleId;
  label: string;
  /** Duración permitida por clip (segundos). */
  clipDuration: { min: number; max: number };
  hookMaxSec: number;
  /** Tope para estancias secundarias (importance=standard), o null sin tope extra. */
  secondaryMaxSec: number | null;
  defaultTransition: Transition;
  endTransition: Transition;
  transitionFrames: number;
  defaultAnimation: TextAnimation;
  layoutCycle: readonly TextLayout[];
  uppercaseTitles: boolean;
  accentLine: boolean;
  zoomTo: number;
  endCardVeil: string;
  grade: GradeSpec;
  defaultFonts: { title: FontFamily; body: FontFamily };
  defaultLabelStyle: LabelStyle;
}

export const STYLES: Readonly<Record<StyleId, StyleSpec>> = {
  editorial_luxury: {
    id: 'editorial_luxury',
    label: 'Editorial luxury',
    clipDuration: { min: 2.5, max: 4.0 },
    hookMaxSec: 3.0,
    secondaryMaxSec: null,
    defaultTransition: 'fade',
    endTransition: 'fade',
    transitionFrames: 12,
    defaultAnimation: 'fade_in',
    layoutCycle: ['center_bold', 'lower_third_left', 'top_badge'],
    uppercaseTitles: false,
    accentLine: false,
    zoomTo: 1.04,
    endCardVeil: 'rgba(16,14,12,0.74)',
    grade: { contrast: 1.05, brightness: 0.01, saturation: 1.06 },
    defaultFonts: { title: 'Playfair Display', body: 'Plus Jakarta Sans' },
    defaultLabelStyle: 'plain',
  },
  urban_dynamic: {
    id: 'urban_dynamic',
    label: 'Urban dynamic',
    clipDuration: { min: 1.5, max: 2.8 },
    hookMaxSec: 3.0,
    secondaryMaxSec: 2.5,
    defaultTransition: 'slide',
    endTransition: 'cut',
    transitionFrames: 8,
    defaultAnimation: 'slide_up',
    layoutCycle: ['lower_third_left', 'top_badge', 'center_bold'],
    uppercaseTitles: true,
    accentLine: false,
    zoomTo: 1.03,
    endCardVeil: 'rgba(12,14,18,0.76)',
    grade: { contrast: 1.08, brightness: 0.02, saturation: 1.14 },
    defaultFonts: { title: 'Montserrat', body: 'Inter' },
    defaultLabelStyle: 'pill',
  },
  warm_minimal: {
    id: 'warm_minimal',
    label: 'Warm minimal',
    clipDuration: { min: 2.0, max: 3.5 },
    hookMaxSec: 3.0,
    secondaryMaxSec: 2.5,
    defaultTransition: 'fade',
    endTransition: 'fade',
    transitionFrames: 9,
    defaultAnimation: 'fade_in',
    layoutCycle: ['lower_third_left', 'center_bold', 'top_badge'],
    uppercaseTitles: false,
    accentLine: true,
    zoomTo: 1.03,
    endCardVeil: 'rgba(22,18,15,0.72)',
    grade: { contrast: 1.04, brightness: 0.03, saturation: 1.08 },
    defaultFonts: { title: 'Cormorant Garamond', body: 'DM Sans' },
    defaultLabelStyle: 'plain',
  },
  bold_showcase: {
    id: 'bold_showcase',
    label: 'Bold showcase',
    clipDuration: { min: 1.5, max: 2.8 },
    hookMaxSec: 3.0,
    secondaryMaxSec: null,
    defaultTransition: 'wipe',
    endTransition: 'cut',
    transitionFrames: 8,
    defaultAnimation: 'staggered',
    layoutCycle: ['center_bold', 'top_badge', 'lower_third_left'],
    uppercaseTitles: true,
    accentLine: false,
    zoomTo: 1.05,
    endCardVeil: 'rgba(10,10,10,0.78)',
    grade: { contrast: 1.07, brightness: 0.02, saturation: 1.1 },
    defaultFonts: { title: 'Archivo Black', body: 'Archivo' },
    defaultLabelStyle: 'boxed',
  },
};

export const DEFAULT_STYLE: StyleId = 'warm_minimal';
