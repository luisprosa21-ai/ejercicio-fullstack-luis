import { z } from 'zod';

/**
 * Vocabulario cerrado de v2. Cualquier valor que circule entre IA, dominio,
 * base de datos y Remotion sale de estas listas (ver docs/architecture.md).
 */
export const STYLE_IDS = [
  'editorial_luxury',
  'urban_dynamic',
  'warm_minimal',
  'bold_showcase',
] as const;
export const styleIdSchema = z.enum(STYLE_IDS);
export type StyleId = z.infer<typeof styleIdSchema>;

export const HOOK_VARIANTS = ['full_centered', 'clean_reveal_side', 'quick_flash'] as const;
export const hookVariantSchema = z.enum(HOOK_VARIANTS);
export type HookVariant = z.infer<typeof hookVariantSchema>;

/** Transiciones soportadas por Remotion en v2 (no hay motor FFmpeg de render). */
export const TRANSITIONS = ['cut', 'fade', 'slide', 'wipe'] as const;
export const transitionSchema = z.enum(TRANSITIONS);
export type Transition = z.infer<typeof transitionSchema>;

export const TEXT_LAYOUTS = [
  'center_bold',
  'lower_third_left',
  'top_badge',
  'clean_no_text',
] as const;
export const textLayoutSchema = z.enum(TEXT_LAYOUTS);
export type TextLayout = z.infer<typeof textLayoutSchema>;

export const TEXT_ANIMATIONS = ['fade_in', 'slide_up', 'staggered'] as const;
export const textAnimationSchema = z.enum(TEXT_ANIMATIONS);
export type TextAnimation = z.infer<typeof textAnimationSchema>;

export const ROOM_TYPES = [
  'living',
  'kitchen',
  'bedroom',
  'bathroom',
  'exterior',
  'other',
] as const;
export const roomTypeSchema = z.enum(ROOM_TYPES);
export type RoomType = z.infer<typeof roomTypeSchema>;

export const IMPORTANCES = ['hero', 'standard'] as const;
export const importanceSchema = z.enum(IMPORTANCES);
export type Importance = z.infer<typeof importanceSchema>;

export const KEN_BURNS = ['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'pan_up'] as const;
export const kenBurnsSchema = z.enum(KEN_BURNS);
export type KenBurns = z.infer<typeof kenBurnsSchema>;

/** Estilo de rótulo del BrandKit (cómo se dibujan title/subtitle). */
export const LABEL_STYLES = ['plain', 'pill', 'bar', 'boxed'] as const;
export const labelStyleSchema = z.enum(LABEL_STYLES);
export type LabelStyle = z.infer<typeof labelStyleSchema>;

/** Familias tipográficas permitidas (cargadas por Remotion vía @remotion/google-fonts). */
export const FONT_FAMILIES = [
  'Playfair Display',
  'Plus Jakarta Sans',
  'Montserrat',
  'Inter',
  'Cormorant Garamond',
  'DM Sans',
  'Archivo Black',
  'Archivo',
] as const;
export const fontFamilySchema = z.enum(FONT_FAMILIES);
export type FontFamily = z.infer<typeof fontFamilySchema>;

export const PROPERTY_TYPES = [
  'ático',
  'dúplex',
  'piso',
  'chalet',
  'adosado',
  'villa',
  'casa',
  'apartamento',
  'estudio',
  'loft',
  'bajo',
  'local',
  'oficina',
  'nave',
  'finca',
] as const;
export const propertyTypeSchema = z.enum(PROPERTY_TYPES);
export type PropertyType = z.infer<typeof propertyTypeSchema>;

export const OPERATIONS = ['venta', 'alquiler', 'traspaso'] as const;
export const operationSchema = z.enum(OPERATIONS);
export type Operation = z.infer<typeof operationSchema>;

export const MEDIA_KINDS = ['video', 'photos'] as const;
export const mediaKindSchema = z.enum(MEDIA_KINDS);
export type MediaKind = z.infer<typeof mediaKindSchema>;
