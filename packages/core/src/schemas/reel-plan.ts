import { z } from 'zod';
import { MUSIC_IDS } from '../music.js';
import {
  hookVariantSchema,
  importanceSchema,
  kenBurnsSchema,
  mediaKindSchema,
  roomTypeSchema,
  styleIdSchema,
  textAnimationSchema,
  textLayoutSchema,
  transitionSchema,
} from '../vocab.js';
import { propertyFactsSchema } from './property.js';

/* ------------------------------------------------------------------ */
/* 1) Esquemas de GENERACIÓN (lo que devuelve Gemini).                */
/*    Sin topes de longitud: el dominio recorta de forma determinista. */
/*    El orden de claves importa: valueInventory antes que clips.      */
/* ------------------------------------------------------------------ */

/** Longitud máxima de cada `visualHighlights` del ReelPlan (recortada por palabra completa). */
export const VISUAL_HIGHLIGHT_MAX = 70;

const nullableString = z.string().nullable();
const nullableNumber = z.number().nullable();

export const aiPropertySchema = z
  .object({
    propertyType: nullableString.describe('Tipo de inmueble en minúsculas o null'),
    operation: nullableString.describe('venta | alquiler | traspaso o null'),
    price: nullableNumber.describe('Precio en euros o null; nunca inventado'),
    location: nullableString,
    areaM2: nullableNumber,
    rooms: z.number().int().nullable(),
    bathrooms: z.number().int().nullable(),
  })
  .strict();

const aiCopy = {
  title: z
    .string()
    .describe(
      'Máx. 5 palabras: qué aporta el plano (uso, conexión, atractivo inconfundible); nunca estancia + adjetivo genérico, micro-inventario ni horas o especies no verificables',
    ),
  subtitle: z
    .string()
    .describe(
      'Máx. 4 palabras de valor comercial o vacío; vacío antes que relleno o detalle inventado',
    ),
};

const aiClipCommon = {
  importance: importanceSchema,
  room: z.string().describe('Estancia en español, p. ej. "salón", "cocina"'),
  roomType: roomTypeSchema,
  transitionIn: transitionSchema,
  textLayout: textLayoutSchema,
  textAnimation: textAnimationSchema,
  ...aiCopy,
};

export const aiVideoClipSchema = z
  .object({
    startSec: z.number().min(0),
    endSec: z.number().min(0),
    endsOnTurn: z.boolean().describe('true si el plano termina en un giro brusco de cámara'),
    ...aiClipCommon,
  })
  .strict();

export const aiPhotoClipSchema = z
  .object({
    photoIndex: z.number().int().min(0).describe('Índice 0-based de la foto en el lote'),
    durationSec: z.number().positive(),
    kenBurns: kenBurnsSchema,
    ...aiClipCommon,
  })
  .strict();

const aiEndCardSchema = z
  .object({ headline: z.string(), detailsLine: z.string(), cta: z.string() })
  .strict();

function aiPlanSchema<C extends z.ZodType, I extends z.ZodType>(inventoryItem: I, clip: C) {
  return z
    .object({
      property: aiPropertySchema,
      visualHighlights: z.array(z.string()),
      valueInventory: z.array(inventoryItem),
      visualStyle: styleIdSchema,
      hookVariant: hookVariantSchema,
      musicId: z.enum(MUSIC_IDS),
      hookTitle: z.string().describe('Gancho de máx. 4 palabras'),
      clips: z.array(clip),
      endCard: aiEndCardSchema,
    })
    .strict();
}

export const aiVideoPlanSchema = aiPlanSchema(
  z.object({ item: z.string(), atSec: z.number().min(0), hero: z.boolean() }).strict(),
  aiVideoClipSchema,
);
export const aiPhotoPlanSchema = aiPlanSchema(
  z.object({ item: z.string(), photoIndex: z.number().int().min(0), hero: z.boolean() }).strict(),
  aiPhotoClipSchema,
);
export type AiVideoPlan = z.infer<typeof aiVideoPlanSchema>;
export type AiPhotoPlan = z.infer<typeof aiPhotoPlanSchema>;
export type AiVideoClip = z.infer<typeof aiVideoClipSchema>;
export type AiPhotoClip = z.infer<typeof aiPhotoClipSchema>;
export type AiPlan = AiVideoPlan | AiPhotoPlan;

/* ------------------------------------------------------------------ */
/* 2) ReelPlan normalizado: salida del dominio, versionado en BD.      */
/* ------------------------------------------------------------------ */

const planClipCommon = {
  importance: importanceSchema,
  room: z.string().max(40),
  roomType: roomTypeSchema,
  transitionIn: transitionSchema,
  textLayout: textLayoutSchema,
  textAnimation: textAnimationSchema,
  title: z.string().max(60),
  subtitle: z.string().max(40),
};

export const planVideoClipSchema = z
  .object({
    kind: z.literal('video'),
    startSec: z.number().min(0),
    endSec: z.number().positive(),
    ...planClipCommon,
  })
  .strict()
  .refine((c) => c.endSec > c.startSec, 'endSec debe ser mayor que startSec');

export const planPhotoClipSchema = z
  .object({
    kind: z.literal('photo'),
    photoIndex: z.number().int().min(0),
    durationSec: z.number().positive(),
    kenBurns: kenBurnsSchema,
    ...planClipCommon,
  })
  .strict();

export const planClipSchema = z.union([planVideoClipSchema, planPhotoClipSchema]);
export type PlanVideoClip = z.infer<typeof planVideoClipSchema>;
export type PlanPhotoClip = z.infer<typeof planPhotoClipSchema>;
export type PlanClip = PlanVideoClip | PlanPhotoClip;

export const reelPlanSchema = z
  .object({
    mediaKind: mediaKindSchema,
    property: propertyFactsSchema,
    visualStyle: styleIdSchema,
    hookVariant: hookVariantSchema,
    hookTitle: z.string().min(1).max(60),
    musicId: z.union([z.enum(MUSIC_IDS), z.literal('none')]),
    showPrice: z.boolean(),
    visualHighlights: z.array(z.string().max(VISUAL_HIGHLIGHT_MAX)).max(8),
    clips: z.array(planClipSchema).min(1).max(20),
    endCard: z
      .object({
        headline: z.string().min(1).max(60),
        detailsLine: z.string().max(120),
        cta: z.string().min(1).max(40),
      })
      .strict(),
    warnings: z.array(z.string()),
  })
  .strict();
export type ReelPlan = z.infer<typeof reelPlanSchema>;
