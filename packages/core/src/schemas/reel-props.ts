import { z } from 'zod';
import {
  fontFamilySchema,
  hookVariantSchema,
  importanceSchema,
  kenBurnsSchema,
  labelStyleSchema,
  styleIdSchema,
  textAnimationSchema,
  textLayoutSchema,
  transitionSchema,
} from '../vocab.js';
import { hexColorSchema } from './brand-kit.js';

/** Tokens de marca ya resueltos (sin opcionales) tal y como los consume Remotion. */
export const resolvedBrandSchema = z
  .object({
    name: z.string(),
    primaryColor: hexColorSchema,
    accentColor: hexColorSchema,
    surfaceColor: hexColorSchema,
    textOnAccent: hexColorSchema,
    fonts: z.object({ title: fontFamilySchema, body: fontFamilySchema }).strict(),
    labelStyle: labelStyleSchema,
    logoSrc: z.string().nullable(),
    watermark: z.boolean(),
  })
  .strict();
export type ResolvedBrand = z.infer<typeof resolvedBrandSchema>;

const propsClipCommon = {
  durationInFrames: z.number().int().positive(),
  /** Frames de transición con el clip anterior (0 en el primero). */
  transitionInFrames: z.number().int().min(0),
  transitionIn: transitionSchema,
  importance: importanceSchema,
  layout: textLayoutSchema,
  animation: textAnimationSchema,
  title: z.string(),
  subtitle: z.string(),
};

export const reelPropsClipSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('video'), src: z.string().min(1), ...propsClipCommon }).strict(),
  z
    .object({
      kind: z.literal('photo'),
      src: z.string().min(1),
      kenBurns: kenBurnsSchema,
      ...propsClipCommon,
    })
    .strict(),
]);
export type ReelPropsClip = z.infer<typeof reelPropsClipSchema>;

/** Props de la composición Remotion `Reel` (1080×1920 @ 30 fps). */
export const reelPropsSchema = z
  .object({
    visualStyle: styleIdSchema,
    hookVariant: hookVariantSchema,
    brand: resolvedBrandSchema,
    clips: z.array(reelPropsClipSchema).min(1),
    musicSrc: z.string().nullable(),
    endCard: z
      .object({
        headline: z.string(),
        detailsLine: z.string(),
        cta: z.string(),
        backgroundSrc: z.string().nullable(),
        transitionInFrames: z.number().int().min(0),
      })
      .strict(),
  })
  .strict();
export type ReelProps = z.infer<typeof reelPropsSchema>;
