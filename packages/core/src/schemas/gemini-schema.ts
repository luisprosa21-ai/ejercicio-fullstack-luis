import { z } from 'zod';
import { aiPhotoPlanSchema, aiVideoPlanSchema } from './reel-plan.js';
import type { MediaKind } from '../vocab.js';

/**
 * JSON Schema para `responseJsonSchema` de Gemini, generado desde Zod
 * (fuente única de verdad). Se elimina `$schema` porque la API no lo admite.
 */
export function geminiResponseSchema(kind: MediaKind): Record<string, unknown> {
  const schema = kind === 'video' ? aiVideoPlanSchema : aiPhotoPlanSchema;
  const json = z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'output' }) as Record<
    string,
    unknown
  >;
  delete json.$schema;
  return json;
}
