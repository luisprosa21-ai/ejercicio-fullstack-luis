import OpenAI from 'openai';
import fs from 'node:fs/promises';
import type { ExtractedFrame, RenderPlan } from './video.service';

const MODEL = 'gpt-5.4';

export interface PropertyData {
  type: string | null;
  operation: string | null;
  price: number | null;
  location: string | null;
  area_m2: number | null;
  rooms: number | null;
  bathrooms: number | null;
}

export interface ReelPlan extends RenderPlan {
  property: PropertyData;
  visual_highlights: string[];
}

export interface TokenUsage {
  input_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
}

export class AppError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

const nullable = (type: 'string' | 'number' | 'integer') => ({ type: [type, 'null'] });

const REEL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['property', 'visual_highlights', 'hook_title', 'clips', 'end_card'],
  properties: {
    property: {
      type: 'object',
      additionalProperties: false,
      required: ['type', 'operation', 'price', 'location', 'area_m2', 'rooms', 'bathrooms'],
      properties: {
        type: nullable('string'),
        operation: nullable('string'),
        price: nullable('number'),
        location: nullable('string'),
        area_m2: nullable('number'),
        rooms: nullable('integer'),
        bathrooms: nullable('integer'),
      },
    },
    visual_highlights: { type: 'array', items: { type: 'string' } },
    hook_title: { type: 'string' },
    clips: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['start_sec', 'end_sec', 'caption'],
        properties: {
          start_sec: { type: 'number' },
          end_sec: { type: 'number' },
          caption: { type: 'string' },
        },
      },
    },
    end_card: {
      type: 'object',
      additionalProperties: false,
      required: ['headline', 'details_line', 'cta'],
      properties: {
        headline: { type: 'string' },
        details_line: { type: 'string' },
        cta: { type: 'string' },
      },
    },
  },
} as const;

const SYSTEM_PROMPT = `Eres editor de vídeo y copywriter inmobiliario experto en Reels/TikTok en España.
Recibes la nota libre de un inmueble y fotogramas de un vídeo en bruto, cada uno con su timestamp en segundos.

1. Normaliza la nota en "property": type (piso, ático, chalet...), operation (venta, alquiler...), price (número en euros), location, area_m2, rooms, bathrooms.
   Si un dato no aparece EXPLÍCITAMENTE en la nota, devuelve null. PROHIBIDO inventar o estimar cifras.
2. "visual_highlights": elementos reales y visibles en los fotogramas (piscina, vistas al mar, chimenea, cocina abierta, terraza...). Nada que no se vea.
3. "clips": entre 6 y 7 clips de 2.5 a 3.5 s cada uno (total 18–24 s), con start_sec/end_sec dentro de la duración del vídeo y basados en los timestamps de los fotogramas.
   Ordénalos narrativamente para publicidad, no cronológicamente: hook de mayor impacto (exterior, vistas, piscina o salón luminoso) -> zonas sociales -> dormitorios/extras.
   No repitas el mismo plano ni solapes clips.
4. Descarta estrictamente planos feos o muertos: cuartos técnicos, lavadoras, depuradoras, pintura desconchada, garajes oscuros, pasillos vacíos, paredes sin interés, planos movidos o desenfocados.
5. "caption" de cada clip: rótulo comercial en español, máximo 6 palabras, que describa lo que se ve en ESE plano.
6. "hook_title": titular breve y llamativo (máx. 7 palabras) para el primer clip.
7. "end_card": headline (máx. 6 palabras), details_line construida SOLO con datos no nulos de "property" separados por " · " (p. ej. "350.000 € · 3 hab · 2 baños · 120 m²"); si no hay datos, cadena vacía. Nunca escribas "Sin dato", "N/D" ni similares. cta: llamada a la acción breve.`;

export async function analyzeProperty(
  apiKey: string,
  propertyInfo: string,
  frames: ExtractedFrame[],
  videoDuration: number,
): Promise<{ plan: ReelPlan; usage: TokenUsage }> {
  // BYOK: el cliente vive solo durante esta llamada; la key nunca se persiste ni se registra.
  const client = new OpenAI({ apiKey, maxRetries: 1, timeout: 180_000 });

  const content: OpenAI.Chat.Completions.ChatCompletionContentPart[] = [
    {
      type: 'text',
      text: `Duración total del vídeo: ${videoDuration.toFixed(2)} s.\n\nNota del inmueble:\n"""\n${propertyInfo}\n"""\n\nFotogramas:`,
    },
  ];
  for (const [i, frame] of frames.entries()) {
    const b64 = (await fs.readFile(frame.path)).toString('base64');
    content.push({ type: 'text', text: `Fotograma ${i + 1} · t=${frame.timestamp.toFixed(2)} s` });
    content.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}`, detail: 'low' } });
  }

  let response: OpenAI.Chat.Completions.ChatCompletion;
  try {
    response = await client.chat.completions.create({
      model: MODEL,
      reasoning_effort: 'low',
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'reel_plan', strict: true, schema: REEL_SCHEMA as unknown as Record<string, unknown> },
      },
    });
  } catch (err) {
    throw toAppError(err);
  }

  const message = response.choices[0]?.message;
  if (message?.refusal) throw new AppError('AI_REFUSAL', 'El modelo rechazó procesar este contenido.');
  if (!message?.content) throw new AppError('AI_EMPTY', 'La IA no devolvió ningún plan de edición.');

  let plan: ReelPlan;
  try {
    plan = JSON.parse(message.content) as ReelPlan;
  } catch {
    throw new AppError('AI_INVALID', 'La respuesta de la IA no es un JSON válido.');
  }
  plan.end_card.details_line = safeDetailsLine(plan.end_card.details_line, plan.property);

  const u = response.usage;
  const usage: TokenUsage = {
    input_tokens: u?.prompt_tokens ?? 0,
    output_tokens: u?.completion_tokens ?? 0,
    reasoning_tokens: u?.completion_tokens_details?.reasoning_tokens ?? 0,
    total_tokens: u?.total_tokens ?? 0,
  };
  return { plan, usage };
}

/** Red de seguridad: si el modelo cuela un "sin dato"/null, se reconstruye la línea solo con datos reales. */
function safeDetailsLine(line: string, p: PropertyData): string {
  if (line && !/sin dato|n\/d|null|undefined|desconocid/i.test(line)) return line;
  const fmt = new Intl.NumberFormat('es-ES');
  const parts = [
    p.price !== null ? `${fmt.format(p.price)} €${p.operation?.toLowerCase().includes('alquiler') ? '/mes' : ''}` : null,
    p.rooms !== null ? `${p.rooms} hab` : null,
    p.bathrooms !== null ? `${p.bathrooms} ${p.bathrooms === 1 ? 'baño' : 'baños'}` : null,
    p.area_m2 !== null ? `${fmt.format(p.area_m2)} m²` : null,
    p.location,
  ];
  return parts.filter(Boolean).join(' · ');
}

function toAppError(err: unknown): AppError {
  // Nunca propagamos el mensaje original: OpenAI incluye fragmentos de la key en algunos errores 401.
  if (err instanceof OpenAI.APIConnectionError)
    return new AppError('AI_TIMEOUT', 'No se pudo conectar con OpenAI. Inténtalo de nuevo.');
  if (err instanceof OpenAI.APIError) {
    const code = err.code ?? '';
    if (err.status === 401) return new AppError('INVALID_API_KEY', 'La API key de OpenAI no es válida o ha sido revocada.');
    if (err.status === 429 && code === 'insufficient_quota')
      return new AppError('NO_CREDIT', 'Tu cuenta de OpenAI no tiene saldo suficiente. Revisa la facturación.');
    if (err.status === 429) return new AppError('RATE_LIMIT', 'OpenAI ha limitado las peticiones. Espera un momento y reintenta.');
    if (err.status === 403 || err.status === 404 || code === 'model_not_found')
      return new AppError('MODEL_ACCESS', `Tu cuenta de OpenAI no tiene acceso al modelo ${MODEL}.`);
    if (err.status === 400) return new AppError('AI_BAD_REQUEST', 'OpenAI rechazó la petición (400). Prueba con otro vídeo.');
    return new AppError('AI_ERROR', `Error de OpenAI (${err.status ?? 'red'}). Inténtalo de nuevo.`);
  }
  return new AppError('AI_ERROR', 'Error inesperado al analizar el vídeo con IA.');
}
