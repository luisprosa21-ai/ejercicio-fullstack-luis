import { z } from 'zod';
import { operationSchema, propertyTypeSchema } from '../vocab.js';

/**
 * Metadatos estructurados del inmueble. Todos opcionales; cuando existen son
 * la fuente de verdad frente a la nota libre (`note`) y frente a la IA.
 */
export const propertyFactsSchema = z
  .object({
    propertyType: propertyTypeSchema.optional(),
    operation: operationSchema.optional(),
    price: z.number().positive().max(1e9).optional(),
    location: z.string().trim().min(2).max(80).optional(),
    areaM2: z.number().positive().max(1e6).optional(),
    rooms: z.number().int().min(0).max(50).optional(),
    bathrooms: z.number().int().min(0).max(50).optional(),
  })
  .strict();
export type PropertyFacts = z.infer<typeof propertyFactsSchema>;

export const FACT_KEYS = [
  'propertyType',
  'operation',
  'price',
  'location',
  'areaM2',
  'rooms',
  'bathrooms',
] as const satisfies readonly (keyof PropertyFacts)[];
export type FactKey = (typeof FACT_KEYS)[number];
