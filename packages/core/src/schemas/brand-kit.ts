import { z } from 'zod';
import { HEX_COLOR_RE, WCAG, contrastRatio, normalizeHex } from '../color.js';
import { fontFamilySchema, labelStyleSchema } from '../vocab.js';

export const hexColorSchema = z
  .string()
  .regex(HEX_COLOR_RE, 'Color hexadecimal #RGB o #RRGGBB')
  .transform(normalizeHex);

/**
 * Design tokens de un cliente. Diferencia marcas sin duplicar plantillas.
 * - primaryColor: color de marca (barra de progreso, divisores, fondo de marca).
 * - accentColor: realce (botón CTA, píldoras, líneas de acento).
 * - surfaceColor: superficie de paneles (EndCard, cajas de rótulo).
 * - textOnAccent: texto sobre accentColor.
 */
export const brandKitSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    primaryColor: hexColorSchema,
    accentColor: hexColorSchema,
    surfaceColor: hexColorSchema,
    textOnAccent: hexColorSchema,
    fonts: z.object({ title: fontFamilySchema, body: fontFamilySchema }).strict().optional(),
    labelStyle: labelStyleSchema.optional(),
    logo: z
      .object({ src: z.string().min(1).max(2048) })
      .strict()
      .nullable()
      .default(null),
    watermark: z.boolean().default(true),
    ctaText: z.string().trim().min(1).max(40).nullable().default(null),
    showPrice: z.boolean().default(true),
  })
  .strict()
  .superRefine((kit, ctx) => {
    const textRatio = contrastRatio(kit.textOnAccent, kit.accentColor);
    if (textRatio < WCAG.text) {
      ctx.addIssue({
        code: 'custom',
        path: ['textOnAccent'],
        message: `Contraste textOnAccent/accentColor ${textRatio.toFixed(2)} < ${WCAG.text} (WCAG AA)`,
      });
    }
    const surfaceRatio = contrastRatio(kit.primaryColor, kit.surfaceColor);
    if (surfaceRatio < WCAG.graphic) {
      ctx.addIssue({
        code: 'custom',
        path: ['primaryColor'],
        message: `Contraste primaryColor/surfaceColor ${surfaceRatio.toFixed(2)} < ${WCAG.graphic} (WCAG 1.4.11)`,
      });
    }
  });
export type BrandKit = z.infer<typeof brandKitSchema>;
export type BrandKitInput = z.input<typeof brandKitSchema>;

export const DEFAULT_BRAND_KIT: BrandKit = brandKitSchema.parse({
  name: 'Neutral',
  primaryColor: '#1DB89A',
  accentColor: '#F5C200',
  surfaceColor: '#14110F',
  textOnAccent: '#14110F',
});
