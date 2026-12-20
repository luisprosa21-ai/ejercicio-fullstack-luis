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
  transitions: readonly Transition[];
  defaultTransition: Transition;
  endTransition: Transition;
  transitionFrames: number;
  /** Máximo de transiciones animadas (no `cut`) por reel; null = sin tope. Nunca dos seguidas si hay tope. */
  maxAnimatedTransitions: number | null;
  defaultAnimation: TextAnimation;
  layoutCycle: readonly TextLayout[];
  /** Layout obligatorio del clip 0, o null si manda la IA/el editor. */
  hookLayout: TextLayout | null;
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
    transitions: ['cut', 'fade'],
    defaultTransition: 'fade',
    endTransition: 'fade',
    transitionFrames: 12,
    maxAnimatedTransitions: null,
    defaultAnimation: 'fade_in',
    layoutCycle: ['center_bold', 'lower_third_left', 'top_badge'],
    hookLayout: null,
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
    transitions: ['cut', 'slide'],
    defaultTransition: 'slide',
    endTransition: 'cut',
    transitionFrames: 8,
    maxAnimatedTransitions: 2,
    defaultAnimation: 'slide_up',
    layoutCycle: ['lower_third_left', 'top_badge', 'center_bold'],
    hookLayout: null,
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
    transitions: ['cut', 'fade'],
    defaultTransition: 'fade',
    endTransition: 'fade',
    transitionFrames: 9,
    maxAnimatedTransitions: null,
    defaultAnimation: 'fade_in',
    layoutCycle: ['lower_third_left', 'center_bold', 'top_badge'],
    hookLayout: 'lower_third_left',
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
    transitions: ['cut', 'wipe', 'fade'],
    defaultTransition: 'wipe',
    endTransition: 'cut',
    transitionFrames: 8,
    maxAnimatedTransitions: 2,
    defaultAnimation: 'staggered',
    layoutCycle: ['center_bold', 'top_badge', 'lower_third_left'],
    hookLayout: null,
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
