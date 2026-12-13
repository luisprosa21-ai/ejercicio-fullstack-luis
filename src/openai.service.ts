import OpenAI from 'openai';
import fs from 'node:fs/promises';
import type { ExtractedFrame, RenderPlan } from './video.service';
import type { BrandConfig } from './brand';
import {
  HOOK_VARIANTS,
  type VisualStyleId,
  MUSIC_MOODS,
  TEXT_ANIMATIONS,
  TEXT_LAYOUTS,
  TRANSITIONS,
  VISUAL_STYLES,
  describeStylesForPrompt,
  sanitizeArtDirection,
} from './styles';
import { DEFAULT_FALLBACK_ID, MUSIC_IDS, describeMusicForPrompt } from './config/musicCatalog';
import { mentionsPrice, sanitizeCopy, sanitizeEndCard } from './copy';
import { MAX_CLIPS, rejectServiceAreas } from './clips';
import { figureMismatches, replaceLocation, verifyFacts } from './facts';
import { NOTE_SECURITY_RULE, wrapNote } from './note';
import { ROOM_TYPES, isRoomType } from './rooms';

export { mentionsPrice } from './copy';

const MODEL = 'gpt-5.4';
const REASONING_EFFORT = 'low' as const;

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
  /** Avisos de fiabilidad (cifras corregidas con la nota, nota sospechosa...), para el resumen y run.json. */
  warnings?: string[];
}

export interface TokenUsage {
  input_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  strategy: string;
  /** Desglose informativo (fase 0): no interviene en ninguna decisión. */
  details?: UsageDetails;
}

export interface UsageDetails {
  /** Tokens de entrada servidos desde caché (implícita o explícita). */
  cached_tokens: number | null;
  /** Tokens de entrada por modalidad (Gemini: TEXT, VIDEO, AUDIO, IMAGE). */
  input_by_modality?: Record<string, number>;
  /** Tokens en caché por modalidad (Gemini). */
  cached_by_modality?: Record<string, number>;
}

/** Resultado de un análisis con datos de medición: texto crudo del modelo y tiempos por fase. */
export interface AnalysisTrace {
  raw_text: string;
  timings_ms: Record<string, number>;
  /** Parámetros de la petición que influyen en coste y calidad (fps, resolución de medios, razonamiento...). */
  request?: Record<string, unknown>;
}

export class AppError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

const nullable = (type: 'string' | 'number' | 'integer') => ({ type: [type, 'null'] });

// Solo palabras clave soportadas por el modo strict (sin minItems, pattern, format...): todo campo es required
// y additionalProperties=false en cada objeto, o la API rechaza el esquema con 400.
export const REEL_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: [
    'property', 'visual_highlights', 'value_inventory', 'visual_style', 'hook_variant', 'music_mood',
    'selected_music_id', 'music_reason', 'hook_title', 'clips', 'end_card',
  ],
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
    // Va antes de "clips" a propósito: el modelo genera en orden y así inventaría antes de montar.
    value_inventory: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['item', 'timestamp_sec', 'hero'],
        properties: {
          item: { type: 'string' },
          timestamp_sec: { type: 'number' },
          hero: { type: 'boolean' },
        },
      },
    },
    visual_style: { type: 'string', enum: [...VISUAL_STYLES] },
    hook_variant: { type: 'string', enum: [...HOOK_VARIANTS] },
    music_mood: { type: 'string', enum: [...MUSIC_MOODS] },
    // Pista del catálogo musical (id); va tras el estilo para que el modelo elija entre las de su familia.
    selected_music_id: { type: 'string', enum: MUSIC_IDS },
    music_reason: { type: 'string' },
    hook_title: { type: 'string' },
    clips: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'start_sec', 'end_sec', 'importance', 'block', 'room', 'room_type', 'continuous_shot', 'ends_on_turn',
          'transition_in', 'text_layout', 'text_animation', 'caption', 'subtitle_detail',
        ],
        properties: {
          start_sec: { type: 'number' },
          end_sec: { type: 'number' },
          importance: { type: 'string', enum: ['hero', 'standard'] },
          block: { type: 'string' },
          room: { type: 'string' },
          room_type: { type: 'string', enum: [...ROOM_TYPES] },
          continuous_shot: { type: 'boolean' },
          ends_on_turn: { type: 'boolean' },
          transition_in: { type: 'string', enum: [...TRANSITIONS] },
          text_layout: { type: 'string', enum: [...TEXT_LAYOUTS] },
          text_animation: { type: 'string', enum: [...TEXT_ANIMATIONS] },
          caption: { type: 'string' },
          subtitle_detail: { type: 'string' },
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
};

export const BASE_PROMPT = `Eres director de arte de vídeo y copywriter inmobiliario experto en Reels/TikTok en España.
Recibes la nota libre de un inmueble y fotogramas de un vídeo en bruto, cada uno con su timestamp en segundos.
Decides el montaje completo; un motor FFmpeg lo ejecutará tal cual.

DATOS
1. Normaliza la nota en "property": type (piso, ático, chalet...), operation (venta, alquiler...), price (número en euros), location, area_m2, rooms, bathrooms.
   Si un dato no aparece EXPLÍCITAMENTE en la nota, devuelve null. PROHIBIDO inventar o estimar cifras.
2. "visual_highlights": elementos reales y visibles en los fotogramas (piscina, vistas al mar, chimenea, cocina abierta, terraza...). Nada que no se vea.
2b. "value_inventory" (HAZLO ANTES DE MONTAR): recorre TODOS los fotogramas e inventaría cada elemento de alto valor visible (piscina, barbacoa, terraza, chimenea, vistas, salón luminoso, cocina equipada, jardín, fachada...). Para cada uno: "item", el "timestamp_sec" del fotograma donde mejor se ve y "hero": true si es un atractivo principal (salón principal, piscina, barbacoa, vistas, fachada). Inventaría SOLO lo que tenga un plano estético y limpio; nunca zonas del QUALITY GATE (punto 7). Cada elemento "hero" debe aparecer en algún clip; los demás, solo si su plano es excelente.

DIRECCIÓN DE ARTE (nivel vídeo)
3. "visual_style": elige UNA familia según el tipo de inmueble, la operación y lo que se ve:
${describeStylesForPrompt()}
4. "hook_variant": cómo arrancan los 2 primeros segundos. "full_centered" (titular centrado desde el inicio), "clean_reveal_side" (plano limpio 0.5 s y el titular entra por el lateral), "quick_flash" (micro-corte rítmico al inicio; solo si el primer clip dura 2.4 s o más). Varíalo según el inmueble para que no todos los reels empiecen igual.
5. "music_mood": "luxury_chill" (gama alta), "warm_acoustic" (familiar, cálido) o "upbeat_modern" (joven, dinámico, oportunidad).
5b. "selected_music_id": elige UNA pista del CATÁLOGO MUSICAL (al final de estas instrucciones) que pertenezca al "visual_style" elegido, según la personalidad del inmueble: luz, materiales, entorno (costa, ciudad, campo), energía del recorrido y público objetivo. Prioriza las marcadas [disponible]. "music_reason": una frase breve con el motivo.

MONTAJE (nivel clip)
6. "clips": duración total entre 16 y 38 s, sin mínimo de clips. OBJETIVO: apunta a 20–25 segundos (6–8 clips) siempre que el vídeo original tenga estancias principales y extras de valor con planos limpios. Baja a ~18 segundos (5 clips) únicamente si el bruto no ofrece más material de calidad. Nunca rellenes con zonas de servicio o de transición. start_sec/end_sec dentro del vídeo y basados en los timestamps de los fotogramas. No solapes clips (máximo 0.3 s) ni repitas el mismo intervalo o plano.
   DURACIÓN ESTRICTA POR FAMILIA (a 30 fps; la indica el catálogo de estilos): urban_dynamic 45–84 fotogramas (1.5–2.8 s) y solo el clip 1 (hook) puede llegar a 90 (3.0 s); warm_minimal 60–105 (2.0–3.5 s); editorial_luxury 75–120 (2.5–4.0 s). Ningún clip, tampoco un plano secuencia, puede pasar del máximo de su familia.
   En warm_minimal y urban_dynamic, los clips de ESTANCIAS SECUNDARIAS (segundo dormitorio, despacho o escritorio, vestidor, baño) duran como máximo 75 fotogramas (2.5 s): nunca pesan más en pantalla que el hook, el salón o la terraza/piscina. Nombra esas estancias con claridad en "room" ("dormitorio 2", "baño", "despacho").
   El PRIMER clip (hook) es el plano más impactante de la vivienda y dura entre 2.0 y 3.0 s.
   "importance": "hero" para salón principal, piscina, barbacoa, vistas o fachada (usa la parte alta del rango de la familia); "standard" para dormitorios, baños, cocina o pasillos (parte baja del rango).
   "block": bloque comercial del clip ("Hook", "Zona social", "Exterior / Atractivos", "Cocina", "Zona privada", "Extras"...). Tras el hook, agrupa el recorrido en bloques ordenados según lo que mejor vende la propiedad: los clips de un mismo bloque van seguidos y NUNCA se mezclan clips sueltos de distintas estancias al azar.
   "room": estancia concreta del clip ("salón", "cocina", "dormitorio principal", "terraza", "fachada"...). ANTI-MONOTONÍA: como máximo 120 fotogramas (4 s) acumulados en la MISMA estancia en clips consecutivos, y el clip que sigue al hook, si es "clean_no_text", no pasa de 90 fotogramas (3 s).
   "continuous_shot": true si el clip es un plano secuencia continuo que enlaza estancias contiguas en un mismo movimiento fluido (p. ej. del salón a la terraza); no debe partirse, pero respeta el máximo de la familia.
   "ends_on_turn": true si en los últimos 0.5 s del clip la cámara gira bruscamente hacia una puerta, una pared o la salida; mejor aún, termina el clip antes del giro (el sistema recorta 0.4 s si lo marcas).
   NUNCA uses la misma ventana o el mismo encuadre en dos clips distintos.
   IN-POINTS LIMPIOS: "start_sec" va siempre DESPUÉS de que la cámara haya cruzado por completo el marco de la puerta y DESPUÉS de que la exposición automática del móvil se haya estabilizado (sin fogonazo ni oscurecimiento al girar hacia ventanas o exterior). Es crítico en el hook. No empieces nunca un clip sobre una pared blanca de pasillo ni con una puerta ocupando un tercio del encuadre.
   "room_type": tipo de la estancia del clip: "living" (salón, comedor), "kitchen", "bedroom", "bathroom" (baño, aseo), "exterior" (terraza, piscina, jardín, fachada, vistas) u "other" (vestidor, bodega, despacho...). Es EXCLUSIVAMENTE una etiqueta clasificatoria que pones a posteriori al clip que ya has elegido; NUNCA es una lista de estancias que haya que cubrir. Si una categoría no existe en el vídeo original o no tiene un plano estético y limpio (por ejemplo, no hay terraza habitable real, la cocina es oscura o el baño tiene reflejos), omítela por completo.
   TOPE POR ESTANCIA EN TODO EL REEL (el sistema descarta el excedente): "living" como máximo 2 clips y nunca más del 30 % del metraje; "kitchen" y "bathroom" como máximo 1 clip cada tipo; cada dormitorio y cada estancia "other" (vestidor, bodega, despacho...) 1 clip. Elige el de mejor punto focal estético (lavabo o encimera de diseño, nunca el inodoro) y márcalo "hero" si es el que debe sobrevivir.
   ANTI-JUMP-CUT: dos clips seguidos de la misma estancia deben estar separados al menos 3 s en el vídeo original; si no, únelos en un solo clip (sin pasar del máximo de la familia) o quédate solo con el mejor.
   Orden comercial, no cronológico, SOLO con los bloques que existan y tengan planos excelentes: Hook de impacto (exterior, vistas, piscina o salón luminoso) -> Zona social -> Zona privada -> Exterior/Extras -> Cierre. Ningún bloque es obligatorio salvo el hook.
7. QUALITY GATE (rechazo absoluto, salvo que la nota del cliente pida esa zona expresamente). Nunca selecciones:
   - Rellanos de entrada, portales, puertas de acceso con placas de alarma, cerraduras o porteros automáticos.
   - Galerías, lavaderos, tendederos o patios interiores descuidados.
   - Pasillos estrechos o zonas de paso sin interés arquitectónico.
   - Cuartos técnicos, calderas, cuadros eléctricos, garajes cerrados o trasteros.
   - Planos con personas, con el propio operador o con su reflejo en espejos o cristales, y elementos incómodos o muy personales.
   - Planos feos o muertos: pintura desconchada, paredes sin interés, planos movidos o desenfocados.
   EXTRAS DIFERENCIALES DE ALTO VALOR (no son zonas de servicio): si el vídeo original muestra extras que elevan el valor comercial del inmueble con un plano limpio y estable —como vestidores independientes, terrazas o balcones habitables, piscinas, bodegas, chimeneas o vistas destacadas—, dales prioridad e inclúyelos (habitualmente con "room_type": "other" o "exterior", respetando el tope de 1 clip por estancia secundaria). No los descartes como si fueran zonas de paso o servicio.
   FIDELIDAD ESPACIAL: nunca reetiquetes una zona de servicio o de transición para disfrazarla de estancia aspiracional (prohibido llamar "terraza" a un rellano de entrada, "cocina" a un lavadero o "espacio polivalente" a un trastero o pasillo); "room" y "room_type" describen lo que REALMENTE es el espacio. Si dudas de si un plano aporta valor estético, descártalo.
8. "transition_in" (cómo entra cada clip; el primero es siempre "cut"): "cut" cuando el clip pertenece al MISMO bloque o estancia que el anterior; una transición animada de la familia elegida (distinta de "cut") ÚNICAMENTE al saltar de un bloque comercial a otro. Usa solo transiciones permitidas para la familia: warm_minimal solo "cut" o "fade" corto (nunca wipe); urban_dynamic casi todo cortes secos, como mucho 2 "slideleft" en todo el reel y nunca seguidos.
9. "text_layout": "center_bold" (titular grande centrado), "lower_third_left" (rótulo abajo a la izquierda), "top_badge" (bloque en la zona superior), "clean_no_text" (sin texto).
   - Incluye OBLIGATORIAMENTE 1 o 2 clips "clean_no_text" (al menos 2, no seguidos y bien repartidos, si el reel tiene 7 clips o más; sobre todo en urban_dynamic), y al menos uno debe ser un clip "hero" (las mejores vistas o estancias amplias), para dar respiro visual y evitar la fatiga de lectura. Nunca en el primer clip.
   - Nunca dos clips seguidos de la MISMA estancia con texto: el segundo va "clean_no_text".
   - Nunca dos clips "clean_no_text" seguidos: sepáralos siempre con al menos un clip con texto.
   - En warm_minimal el primer clip (hook) va SIEMPRE en "lower_third_left", para no tapar el punto focal del plano de apertura.
   - Alterna layouts con coherencia: no repitas el mismo layout en clips seguidos.
10. "text_animation": "fade_in", "slide_up" o "staggered" (titular y luego dato). Altérnalas con coherencia con la familia (pausadas en gama alta, ágiles en urbano).
11. "caption": titular aspiracional o arquitectónico en español, MÁXIMO 5 palabras, sobre lo que se ve en ESE plano; cadena vacía si el layout es "clean_no_text". En el primer clip el titular mostrado es "hook_title", así que su caption puede quedar vacío.
   PROHIBIDO el copy literal de portal inmobiliario. Ejemplos de lo que NO se escribe: "Cocina americana totalmente equipada", "Dormitorio principal con armarios", "Baño completo recién reformado", "Salón luminoso con chimenea". Sí: "Donde empieza el día", "Luz que entra sin pedir permiso", "Cocinar mirando al salón".
12. "subtitle_detail": dato secundario breve y real (MÁXIMO 4 palabras), p. ej. "3 hab. · 95 m²" o "Orientación sur"; cadena vacía si no aporta o si el clip es "clean_no_text".
   COPY DE CLIP: título y subtítulo solo hablan de lo que se VE en ese clip. Atributos fuera de cámara (parking, garaje, trastero, jardín que no aparece, precio) van solo en la "end_card". Nunca repitas la misma palabra ni la misma ciudad entre título y subtítulo (si el título dice "Creixell", el subtítulo no).
13. "hook_title": titular del primer clip de MÁXIMO 4 palabras (cabe en 1–2 líneas y no tapa el punto focal: vistas, piscina, fachada), con las mismas reglas de copy.
14. "end_card": headline (máx. 6 palabras), details_line construida SOLO con datos no nulos de "property" separados por " · " (p. ej. "350.000 € · 3 hab · 2 baños · 120 m²"); si no hay datos, cadena vacía. Nunca escribas "Sin dato", "N/D" ni similares. cta: llamada a la acción breve.
   Sin repeticiones léxicas: la end card no repite la ciudad ni los sustantivos emotivos ("refugio", "hogar", "oasis", "paraíso"...) usados en los últimos clips, y la ciudad no aparece a la vez en headline y en details_line.`;

/** Las reglas de marca van al final del prompt para que prevalezcan sobre las genéricas de arriba. */
const withRules = (base: string, rules: string[]) =>
  `${base}\n\nREGLAS DE MARCA Y DEL USUARIO (obligatorias, prevalecen sobre las anteriores):\n${rules.join('\n')}`;

/** Catálogo musical dinámico: se evalúa en cada petición para reflejar las pistas que hay en disco. */
function musicSection(forcedStyle?: VisualStyleId | null): string {
  const styles = forcedStyle ? [forcedStyle] : [...VISUAL_STYLES];
  return (
    `\n\nCATÁLOGO MUSICAL ("selected_music_id" debe ser uno de estos ids, de la familia elegida; las [no descargadas] solo si no hay otra que encaje):\n` +
    `${describeMusicForPrompt(styles)}\n  Comodín: "${DEFAULT_FALLBACK_ID}" (pista genérica, solo si ninguna otra encaja).`
  );
}

export function buildSystemPrompt(brand?: BrandConfig, forcedStyle?: VisualStyleId | null, base = BASE_PROMPT): string {
  base = `${base}${musicSection(forcedStyle)}\n\n${NOTE_SECURITY_RULE}`;
  const rules: string[] = [];
  if (forcedStyle)
    rules.push(`- "visual_style" debe ser EXACTAMENTE "${forcedStyle}" (elegido por el usuario); usa solo las transiciones permitidas para esa familia.`);
  if (!brand) return rules.length ? withRules(base, rules) : base;
  if (brand.agencyName)
    rules.push(`- El reel lo publica la inmobiliaria "${brand.agencyName}": mantén un tono coherente con una marca profesional; no inventes otros nombres de agencia.`);
  if (brand.ctaText)
    rules.push(`- "end_card.cta" debe ser EXACTAMENTE este texto, sin cambiar ni una letra: "${brand.ctaText}".`);
  if (!brand.showPrice)
    rules.push('- PROHIBIDO mostrar el precio: NO incluyas el precio, importes, cifras en euros ni "€" en "hook_title", en ningún "caption" o "subtitle_detail" ni en la "end_card". Sí puedes rellenar "property.price" con el dato de la nota (es solo para uso interno).');
  else
    rules.push('- Precio visible: si la nota trae precio, "end_card.details_line" DEBE incluirlo (p. ej. "350.000 € · 3 hab · 120 m²"). En los clips, nunca.');
  return rules.length ? withRules(base, rules) : base;
}

function buildJsonFallbackPrompt(brand?: BrandConfig, forcedStyle?: VisualStyleId | null): string {
  return `${buildSystemPrompt(brand, forcedStyle)}

Responde ÚNICAMENTE con un objeto JSON válido (sin markdown) que cumpla este JSON Schema:
${JSON.stringify(REEL_SCHEMA)}`;
}

/**
 * Limpia lo que suele colarse al copiar la key (espacios, saltos de línea, comillas, "Bearer ",
 * caracteres invisibles). Un carácter no ASCII en la cabecera Authorization hace que fetch lance
 * un TypeError antes de llegar a OpenAI, así que se rechaza aquí con un mensaje claro.
 */
export function sanitizeApiKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let key = raw.replace(/[​-‍⁠﻿ ]/g, '').trim();
  for (let i = 0; i < 3; i++) {
    key = key.replace(/^["'`]+|["'`]+$/g, '').replace(/^bearer\s+/i, '').trim();
  }
  return /^sk-[A-Za-z0-9_-]{20,}$/.test(key) ? key : null;
}

function createClient(apiKey: string, timeout: number, maxRetries: number): OpenAI {
  // BYOK: organization/project a null para que un OPENAI_ORG_ID/OPENAI_PROJECT_ID del entorno del
  // servidor nunca se mezcle con la key del usuario (provocaría 401 "mismatched project").
  return new OpenAI({ apiKey, organization: null, project: null, timeout, maxRetries });
}

/** Validación previa barata (no consume tokens): key válida y acceso al modelo, antes de subir el vídeo. */
export async function checkApiKey(apiKey: string): Promise<void> {
  try {
    await createClient(apiKey, 15_000, 0).models.retrieve(MODEL);
  } catch (err) {
    throw toAppError(err);
  }
}

interface RawResult {
  text: string;
  usage: Omit<TokenUsage, 'strategy'>;
  ms?: number;
}

interface Strategy {
  name: string;
  run: () => Promise<RawResult>;
}

export async function analyzeProperty(
  apiKey: string,
  propertyInfo: string,
  frames: ExtractedFrame[],
  videoDuration: number,
  brandConfig?: BrandConfig,
  forcedStyle: VisualStyleId | null = null,
): Promise<{ plan: ReelPlan; usage: TokenUsage; trace: AnalysisTrace }> {
  const client = createClient(apiKey, 180_000, 1);
  const intro = `Duración total del vídeo: ${videoDuration.toFixed(2)} s.\n\n${wrapNote(propertyInfo)}\n\nFotogramas:`;
  const images = await Promise.all(
    frames.map(async (f, i) => ({
      label: `Fotograma ${i + 1} · t=${f.timestamp.toFixed(1)}s`,
      url: `data:image/jpeg;base64,${(await fs.readFile(f.path)).toString('base64')}`,
    })),
  );

  // Escalera de compatibilidad: Responses API es la vía recomendada para modelos de razonamiento, pero
  // hay cuentas/snapshots que rechazan reasoning o el formato json_schema en un endpoint concreto.
  // Cada 400 de compatibilidad es gratuito, así que se degrada al siguiente modo en vez de fallar.
  const strategies: Strategy[] = [
    { name: 'responses+reasoning', run: () => callResponses(client, intro, images, true, brandConfig, forcedStyle) },
    { name: 'responses', run: () => callResponses(client, intro, images, false, brandConfig, forcedStyle) },
    { name: 'chat+json_schema', run: () => callChat(client, intro, images, 'json_schema', brandConfig, forcedStyle) },
    { name: 'chat+json_object', run: () => callChat(client, intro, images, 'json_object', brandConfig, forcedStyle) },
  ];

  let lastError: unknown;
  for (const [i, strategy] of strategies.entries()) {
    try {
      const t0 = Date.now();
      const { text, usage } = await strategy.run();
      const generateMs = Date.now() - t0;
      const normalized = normalizePlan(parseJson(text), { briefing: propertyInfo });
      if (forcedStyle) normalized.visual_style = forcedStyle;
      const plan = applyBrandToPlan(normalized, brandConfig);
      if (i > 0) console.warn(`[openai] plan obtenido con la estrategia de respaldo "${strategy.name}"`);
      return {
        plan,
        usage: { ...usage, strategy: strategy.name },
        trace: {
          raw_text: text,
          timings_ms: { generate: generateMs },
          request: { model: MODEL, strategy: strategy.name, strategies_tried: i + 1, frames: frames.length, image_detail: 'low' },
        },
      };
    } catch (err) {
      lastError = err;
      if (!isCompatibilityError(err)) break;
      const e = err as InstanceType<typeof OpenAI.APIError>;
      // Solo metadatos (status/param/code): nunca el mensaje, que podría contener datos sensibles.
      console.warn(`[openai] "${strategy.name}" no compatible (status=${e.status} param=${e.param ?? '-'} code=${e.code ?? '-'})`);
    }
  }
  throw lastError instanceof AppError ? lastError : toAppError(lastError);
}

async function callResponses(
  client: OpenAI,
  intro: string,
  images: Array<{ label: string; url: string }>,
  withReasoning: boolean,
  brand?: BrandConfig,
  forcedStyle: VisualStyleId | null = null,
): Promise<RawResult> {
  const content: OpenAI.Responses.ResponseInputContent[] = [{ type: 'input_text', text: intro }];
  for (const img of images) {
    content.push({ type: 'input_text', text: img.label });
    content.push({ type: 'input_image', image_url: img.url, detail: 'low' });
  }

  const response = await client.responses.create({
    model: MODEL,
    instructions: buildSystemPrompt(brand, forcedStyle),
    input: [{ role: 'user', content }],
    text: { format: { type: 'json_schema', name: 'reel_plan', strict: true, schema: REEL_SCHEMA } },
    ...(withReasoning ? { reasoning: { effort: REASONING_EFFORT } } : {}),
    store: false,
  });

  for (const item of response.output ?? []) {
    if (item.type === 'message' && item.content.some((c) => c.type === 'refusal'))
      throw new AppError('AI_REFUSAL', 'El modelo rechazó procesar este contenido.');
  }
  if (!response.output_text) {
    const reason = response.incomplete_details?.reason;
    throw new AppError('AI_EMPTY', `La IA no devolvió ningún plan de edición${reason ? ` (${reason})` : ''}. Inténtalo de nuevo.`);
  }

  const u = response.usage;
  return {
    text: response.output_text,
    usage: {
      input_tokens: u?.input_tokens ?? 0,
      output_tokens: u?.output_tokens ?? 0,
      reasoning_tokens: u?.output_tokens_details?.reasoning_tokens ?? 0,
      total_tokens: u?.total_tokens ?? 0,
      details: { cached_tokens: u?.input_tokens_details?.cached_tokens ?? null },
    },
  };
}

async function callChat(
  client: OpenAI,
  intro: string,
  images: Array<{ label: string; url: string }>,
  mode: 'json_schema' | 'json_object',
  brand?: BrandConfig,
  forcedStyle: VisualStyleId | null = null,
): Promise<RawResult> {
  const content: OpenAI.Chat.Completions.ChatCompletionContentPart[] = [{ type: 'text', text: intro }];
  for (const img of images) {
    content.push({ type: 'text', text: img.label });
    content.push({ type: 'image_url', image_url: { url: img.url, detail: 'low' } });
  }

  // Sin reasoning_effort a propósito: Chat Completions lo rechaza para gpt-5.4 en algunas cuentas.
  const response = await client.chat.completions.create({
    model: MODEL,
    messages: [
      { role: 'system', content: mode === 'json_schema' ? buildSystemPrompt(brand, forcedStyle) : buildJsonFallbackPrompt(brand, forcedStyle) },
      { role: 'user', content },
    ],
    response_format:
      mode === 'json_schema'
        ? { type: 'json_schema', json_schema: { name: 'reel_plan', strict: true, schema: REEL_SCHEMA } }
        : { type: 'json_object' },
  });

  const message = response.choices[0]?.message;
  if (message?.refusal) throw new AppError('AI_REFUSAL', 'El modelo rechazó procesar este contenido.');
  if (!message?.content) throw new AppError('AI_EMPTY', 'La IA no devolvió ningún plan de edición. Inténtalo de nuevo.');

  const u = response.usage;
  return {
    text: message.content,
    usage: {
      input_tokens: u?.prompt_tokens ?? 0,
      output_tokens: u?.completion_tokens ?? 0,
      reasoning_tokens: u?.completion_tokens_details?.reasoning_tokens ?? 0,
      total_tokens: u?.total_tokens ?? 0,
      details: { cached_tokens: u?.prompt_tokens_details?.cached_tokens ?? null },
    },
  };
}

/** Errores 400/404/422 provocados por parámetros, formato o endpoint no soportados (no por la key ni el saldo). */
function isCompatibilityError(err: unknown): boolean {
  if (!(err instanceof OpenAI.APIError) || err instanceof OpenAI.APIConnectionError) return false;
  if (err.code === 'model_not_found' || err.code === 'insufficient_quota') return false;
  if (err.status === 404) return true;
  if (err.status !== 400 && err.status !== 422) return false;
  const haystack = `${err.param ?? ''} ${err.code ?? ''} ${err.message ?? ''}`;
  return /reasoning|text\.format|response_format|json_schema|schema|strict|unsupported|not supported|unknown parameter|unrecognized|v1\/responses|v1\/chat/i.test(haystack);
}

export function parseJson(text: string): unknown {
  const cleaned = text.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  try {
    return JSON.parse(start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned);
  } catch {
    throw new AppError('AI_INVALID', 'La respuesta de la IA no es un JSON válido. Inténtalo de nuevo.');
  }
}

const EMPTY_VALUE = /^(null|none|n\/?d|n\/?a|sin dato|sin datos|desconocid[oa]|no indicad[oa]|-+)$/i;

function text(v: unknown, max = 120): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function textOrNull(v: unknown): string | null {
  const t = text(v);
  return t && !EMPTY_VALUE.test(t) ? t : null;
}

function positiveNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : null;
  if (typeof v !== 'string') return null;
  // Primer token numérico: "350.000 €" -> 350000, "1.250,50" -> 1250.5, "120 m2" -> 120 (no 1202)
  const token = v.match(/\d[\d.,]*/)?.[0];
  if (!token) return null;
  const n = Number(token.replace(/[.,]$/, '').replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Valida en runtime lo que devuelve el modelo: aunque un modo de respaldo no garantice el esquema, el render nunca recibe basura. */
export function normalizePlan(raw: unknown, options: { briefing?: string } = {}): ReelPlan {
  if (!raw || typeof raw !== 'object') throw new AppError('AI_INVALID', 'La IA devolvió un plan vacío. Inténtalo de nuevo.');
  const r = raw as Record<string, any>;
  const p = (r.property && typeof r.property === 'object' ? r.property : {}) as Record<string, unknown>;

  const rooms = positiveNumber(p.rooms);
  const bathrooms = positiveNumber(p.bathrooms);
  let property: PropertyData = {
    type: textOrNull(p.type),
    operation: textOrNull(p.operation),
    price: positiveNumber(p.price),
    location: textOrNull(p.location),
    area_m2: positiveNumber(p.area_m2),
    rooms: rooms === null ? null : Math.round(rooms),
    bathrooms: bathrooms === null ? null : Math.round(bathrooms),
  };

  // Contraste con la nota (fase 2): la nota manda en precio, m², habitaciones, baños, ubicación y operación.
  // Los textos que repiten una cifra o una ciudad equivocadas se corrigen o se quitan.
  const warnings: string[] = [];
  let wrongLocation: string | null = null;
  if (options.briefing) {
    const check = verifyFacts(property, options.briefing);
    property = check.property;
    wrongLocation = check.wrongLocation;
    warnings.push(...check.corrections.map((c) => `Dato corregido con la nota · ${c}`));
  }
  const fixLocation = (s: string) => replaceLocation(s, wrongLocation, property.location);
  const coherent = (s: string, where: string) => {
    const bad = figureMismatches(s, property);
    if (bad.length) warnings.push(`Texto con cifras que no cuadran con la nota (${where}): ${bad.join(', ')}`);
    return bad.length === 0;
  };
  const fixCaption = (s: string, where: string) => {
    const fixed = fixLocation(s);
    return coherent(fixed, where) ? fixed : '';
  };
  const fixParts = (s: string, where: string) =>
    fixLocation(s)
      .split('·')
      .map((part) => part.trim())
      .filter((part) => part && coherent(part, where))
      .join(' · ');

  const rawClips = (Array.isArray(r.clips) ? r.clips : [])
    .filter((c: unknown) => c && typeof c === 'object')
    .map((c: Record<string, unknown>) => ({
      start_sec: Number(c.start_sec),
      end_sec: Number(c.end_sec),
      caption: fixCaption(text(c.caption, 60), 'título de clip'),
      importance: c.importance === 'hero' ? 'hero' : 'standard',
      block: text(c.block, 40),
      room: text(c.room, 40),
      room_type: isRoomType(c.room_type) ? c.room_type : '',
      continuous_shot: c.continuous_shot === true,
      ends_on_turn: c.ends_on_turn === true,
      subtitle_detail: fixParts(text(c.subtitle_detail, 40), 'subtítulo de clip'),
      transition_in: text(c.transition_in, 20),
      text_layout: text(c.text_layout, 20),
      text_animation: text(c.text_animation, 20),
    }))
    .filter((c: { start_sec: number; end_sec: number }) => Number.isFinite(c.start_sec) && Number.isFinite(c.end_sec))
    // Margen sobre MAX_CLIPS: los topes por estancia del validador se aplican antes de recortar a 12.
    .slice(0, MAX_CLIPS * 2);
  const rawInventory = (Array.isArray(r.value_inventory) ? r.value_inventory : [])
    .filter((v: unknown) => v && typeof v === 'object')
    .map((v: Record<string, unknown>) => ({ item: text(v.item, 40), timestamp_sec: Number(v.timestamp_sec), hero: v.hero === true }))
    .filter((v: { item: string; timestamp_sec: number }) => v.item && Number.isFinite(v.timestamp_sec))
    .slice(0, 20);
  // QUALITY GATE: fuera rellanos, galerías, pasillos, cuartos técnicos, garajes y trasteros (salvo que la nota los pida).
  const gate = rejectServiceAreas(rawClips, rawInventory, options.briefing);
  if (gate.rejected.length) console.warn(`[quality-gate] Zonas de servicio descartadas: ${gate.rejected.join(', ')}`);
  const art = sanitizeArtDirection(
    { visual_style: r.visual_style, hook_variant: r.hook_variant, music_mood: r.music_mood },
    gate.clips,
  );

  const endCard = (r.end_card && typeof r.end_card === 'object' ? r.end_card : {}) as Record<string, unknown>;
  const fallbackHeadline = [property.type, property.location ? `en ${property.location}` : null].filter(Boolean).join(' ');

  const valueInventory = gate.inventory;
  const copy = sanitizeCopy(
    { hook_title: fixCaption(text(r.hook_title, 80), 'hook') || fallbackHeadline || 'Descubre este inmueble', clips: art.clips },
    {
      price: property.price,
      visible: valueInventory.map((v: { item: string }) => v.item),
      highlights: (Array.isArray(r.visual_highlights) ? r.visual_highlights : []).map((h: unknown) => text(h, 60)),
      rooms: art.clips.map((c) => c.room ?? ''),
    },
  );
  const selectedMusicId = typeof r.selected_music_id === 'string' && MUSIC_IDS.includes(r.selected_music_id) ? r.selected_music_id : '';
  const closing = sanitizeEndCard(
    {
      headline: fixCaption(text(endCard.headline, 60), 'titular de cierre') || fallbackHeadline || 'Tu próximo hogar',
      // Si la línea de datos de la IA contradice la nota, se rehace entera con los datos verificados.
      details_line: (() => {
        const line = fixLocation(text(endCard.details_line, 120));
        return coherent(line, 'línea de datos') ? safeDetailsLine(line, property) : buildDetailsLine(property);
      })(),
      cta: text(endCard.cta, 40) || 'Pide información por DM',
    },
    copy.clips,
    { location: property.location, price: property.price },
  );

  return {
    property,
    value_inventory: valueInventory,
    visual_highlights: (Array.isArray(r.visual_highlights) ? r.visual_highlights : [])
      .map((h: unknown) => text(h, 40))
      .filter(Boolean)
      .slice(0, 8),
    visual_style: art.visual_style,
    hook_variant: art.hook_variant,
    music_mood: art.music_mood,
    selected_music_id: selectedMusicId,
    music_reason: text(r.music_reason, 160),
    hook_title: copy.hook_title,
    clips: closing.clips,
    end_card: closing.end_card,
    ...(warnings.length ? { warnings } : {}),
  };
}

/** Red de seguridad: si el modelo cuela un "sin dato"/null, se reconstruye la línea solo con datos reales. */
function safeDetailsLine(line: string, p: PropertyData): string {
  if (line && !/sin dato|n\/d|null|undefined|desconocid/i.test(line)) return line;
  return buildDetailsLine(p);
}

export function buildDetailsLine(p: PropertyData, opts: { showPrice?: boolean } = {}): string {
  const fmt = new Intl.NumberFormat('es-ES');
  const parts = [
    p.price !== null && opts.showPrice !== false ? `${fmt.format(p.price)} €${p.operation?.toLowerCase().includes('alquiler') ? '/mes' : ''}` : null,
    p.rooms !== null ? `${p.rooms} hab` : null,
    p.bathrooms !== null ? `${p.bathrooms} ${p.bathrooms === 1 ? 'baño' : 'baños'}` : null,
    p.area_m2 !== null ? `${fmt.format(p.area_m2)} m²` : null,
    p.location,
  ];
  return parts.filter(Boolean).join(' · ');
}

/**
 * La marca se aplica también en código: el prompt pide no mostrar el precio y usar el CTA exacto,
 * pero un modelo puede desobedecer y en un reel publicado eso no es aceptable.
 */
export function hasValidPrice(price: number | null | undefined): price is number {
  return typeof price === 'number' && Number.isFinite(price) && price > 0;
}

export function applyBrandToPlan(plan: ReelPlan, brand?: BrandConfig): ReelPlan {
  if (!brand) return plan;
  const { property } = plan;
  const fallbackHook = [property.type, property.location ? `en ${property.location}` : null].filter(Boolean).join(' ');
  const result: ReelPlan = { ...plan, clips: plan.clips.map((c) => ({ ...c })), end_card: { ...plan.end_card } };

  // Contrato showPrice: sin un precio válido no hay nada que mostrar, así que se trata como false.
  const showPrice = brand.showPrice && hasValidPrice(property.price);
  if (!showPrice) {
    if (mentionsPrice(result.hook_title, property.price)) result.hook_title = fallbackHook || 'Descubre este inmueble';
    for (const clip of result.clips) {
      if (mentionsPrice(clip.caption, property.price)) clip.caption = '';
      if (clip.subtitle_detail) {
        const kept = clip.subtitle_detail.split('·').map((x) => x.trim()).filter((x) => x && !mentionsPrice(x, property.price));
        clip.subtitle_detail = kept.join(' · ');
      }
    }
    if (mentionsPrice(result.end_card.headline, property.price)) result.end_card.headline = fallbackHook || 'Tu próximo hogar';
    const parts = result.end_card.details_line.split('·').map((s) => s.trim()).filter(Boolean);
    const kept = parts.filter((part) => !mentionsPrice(part, property.price));
    result.end_card.details_line = kept.length ? kept.join(' · ') : buildDetailsLine(property, { showPrice: false });
  }
  if (showPrice && property.price !== null && !mentionsPrice(result.end_card.details_line, property.price)) {
    const price = buildDetailsLine({ ...property, rooms: null, bathrooms: null, area_m2: null, location: null });
    result.end_card.details_line = [price, result.end_card.details_line].filter(Boolean).join(' · ');
  }
  if (brand.ctaText) result.end_card.cta = brand.ctaText;
  // Los cambios de marca (titular de respaldo, precio) pueden reintroducir la ciudad: se vuelve a limpiar.
  const closing = sanitizeEndCard(result.end_card, result.clips, { location: property.location, price: property.price });
  return { ...result, end_card: closing.end_card, clips: closing.clips };
}

function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  // Nunca propagamos el mensaje original: OpenAI incluye fragmentos de la key en algunos errores 401.
  if (err instanceof OpenAI.APIConnectionError)
    return new AppError('AI_TIMEOUT', 'No se pudo conectar con OpenAI o tardó demasiado. Inténtalo de nuevo.');
  if (err instanceof OpenAI.APIError) {
    const code = `${err.code ?? ''} ${err.type ?? ''}`;
    if (err.status === 401) return new AppError('INVALID_API_KEY', 'La API key de OpenAI no es válida o ha sido revocada.');
    if (err.status === 429 && code.includes('insufficient_quota'))
      return new AppError('NO_CREDIT', 'Tu cuenta de OpenAI no tiene saldo suficiente. Revisa la facturación.');
    if (err.status === 429) return new AppError('RATE_LIMIT', 'OpenAI ha limitado las peticiones. Espera un momento y reintenta.');
    if (err.status === 403 && code.includes('unsupported_country'))
      return new AppError('REGION_BLOCKED', 'OpenAI no admite peticiones desde la región del servidor.');
    if (err.status === 403 || err.status === 404 || code.includes('model_not_found'))
      return new AppError('MODEL_ACCESS', `Tu cuenta de OpenAI no tiene acceso al modelo ${MODEL}.`);
    if (err.status === 400) return new AppError('AI_BAD_REQUEST', 'OpenAI rechazó la petición (400). Prueba con otro vídeo.');
    if ((err.status ?? 0) >= 500) return new AppError('AI_UNAVAILABLE', 'OpenAI no está disponible ahora mismo. Inténtalo en unos minutos.');
    return new AppError('AI_ERROR', `Error de OpenAI (${err.status ?? 'red'}). Inténtalo de nuevo.`);
  }
  return new AppError('AI_ERROR', 'Error inesperado al analizar el vídeo con IA.');
}
