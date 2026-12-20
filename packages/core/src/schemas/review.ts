import { z } from 'zod';

/**
 * Segunda pasada de crítica editorial (`reviewPlan`): solo texto y salida en formato delta.
 * Un único objeto plano por parche (Gemini maneja peor `oneOf`); la coherencia de cada
 * operación se valida de forma determinista en `applyReviewPatches()`.
 * Sin `trim`: la revisión no ve el movimiento de cámara y recortar a ciegas por el final
 * puede amputar el remate de un paneo.
 */
export const REVIEW_OPS = ['reorder', 'editCopy'] as const;
export const REVIEW_MAX_PATCHES = 3;

export const reviewPatchSchema = z
  .object({
    op: z.enum(REVIEW_OPS),
    order: z
      .array(z.number().int().min(0))
      .optional()
      .describe('reorder: permutación completa de los índices recibidos'),
    index: z.number().int().min(0).optional().describe('editCopy: índice del clip'),
    title: z.string().optional().describe('editCopy: nuevo title'),
    subtitle: z.string().optional().describe('editCopy: nuevo subtitle'),
  })
  .strict();
export type ReviewPatch = z.infer<typeof reviewPatchSchema>;

export const reviewResultSchema = z
  .object({
    approved: z.boolean(),
    patches: z.array(reviewPatchSchema).max(REVIEW_MAX_PATCHES).optional(),
  })
  .strict();
export type ReviewResult = z.infer<typeof reviewResultSchema>;

/** Vista mínima del ReelPlan que recibe la revisión (sin tiempos, rutas ni metadatos técnicos). */
export interface ReviewClipView {
  i: number;
  room: string;
  dur: number;
  hero: boolean;
  /** false = plano limpio (`clean_no_text`) o sin rótulo: no lleva title/subtitle. */
  text: boolean;
  title?: string;
  subtitle?: string;
}

export interface ReviewView {
  style: string;
  property: { propertyType?: string; areaM2?: number; rooms?: number; bathrooms?: number };
  highlights: string[];
  heroItems: string[];
  clips: ReviewClipView[];
}

/** Consumo de tokens de una llamada a la IA (de `usageMetadata`). */
export const tokenUsageSchema = z
  .object({
    promptTokens: z.number().int().min(0),
    outputTokens: z.number().int().min(0),
    thoughtsTokens: z.number().int().min(0),
    totalTokens: z.number().int().min(0),
  })
  .strict();
export type TokenUsage = z.infer<typeof tokenUsageSchema>;

/** JSON Schema de la respuesta de revisión para `responseJsonSchema` (desde Zod). */
export function reviewResponseSchema(): Record<string, unknown> {
  const json = z.toJSONSchema(reviewResultSchema, {
    target: 'draft-2020-12',
    io: 'output',
  }) as Record<string, unknown>;
  delete json.$schema;
  return json;
}
