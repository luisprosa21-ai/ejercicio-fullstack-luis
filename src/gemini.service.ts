import path from 'node:path';
import { statSync } from 'node:fs';
import { ApiError, GoogleGenAI, ThinkingLevel, Type, type Schema, type File as GeminiFile } from '@google/genai';
import type { BrandConfig } from './brand';
import { wrapNote } from './note';
import { describeStylesForPrompt, type VisualStyleId } from './styles';
import {
  AppError,
  BASE_PROMPT,
  REEL_SCHEMA,
  applyBrandToPlan,
  buildSystemPrompt,
  normalizePlan,
  parseJson,
  type ReelPlan,
  type TokenUsage,
  type AnalysisTrace,
} from './openai.service';

/**
 * gemini-2.5-flash se retiró en octubre de 2026 (responde 404 "no longer available"):
 * por defecto se usa el Flash vigente y se puede cambiar con GEMINI_MODEL.
 */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
const FILE_POLL_MS = 2_000;
const FILE_TIMEOUT_MS = Number(process.env.GEMINI_FILE_TIMEOUT_MS) || 180_000;

export type AiProvider = 'gemini' | 'openai';

/**
 * AI_PROVIDER=gemini|openai. Sin definir: gemini si hay GEMINI_API_KEY, si no openai.
 * Si se pide gemini sin clave, se usa openai (BYOK por formulario) y se avisa.
 */
export function resolveAiProvider(): { provider: AiProvider; model: string; warning: string | null } {
  const hasKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  const wanted = process.env.AI_PROVIDER?.trim().toLowerCase();
  const geminiModel = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  if (wanted === 'openai') return { provider: 'openai', model: 'gpt-5.4', warning: null };
  if (wanted === 'gemini' && !hasKey) {
    return { provider: 'openai', model: 'gpt-5.4', warning: 'AI_PROVIDER=gemini sin GEMINI_API_KEY: se usa OpenAI con la key del formulario.' };
  }
  if (wanted === 'gemini' || hasKey) return { provider: 'gemini', model: geminiModel, warning: null };
  return { provider: 'openai', model: 'gpt-5.4', warning: null };
}

/**
 * El esquema común (JSON Schema estricto de OpenAI) traducido al Schema de Gemini: los tipos
 * ["x","null"] pasan a nullable y propertyOrdering fija el orden de generación (inventario antes que clips).
 */
export function toGeminiSchema(node: Record<string, unknown>): Schema {
  const typeMap: Record<string, Type> = {
    object: Type.OBJECT,
    array: Type.ARRAY,
    string: Type.STRING,
    number: Type.NUMBER,
    integer: Type.INTEGER,
    boolean: Type.BOOLEAN,
  };
  const rawType = node.type;
  const types = Array.isArray(rawType) ? rawType : [rawType];
  const main = types.find((t) => t !== 'null') as string;
  const schema: Schema = { type: typeMap[main] };
  if (types.includes('null')) schema.nullable = true;
  if (Array.isArray(node.enum)) schema.enum = node.enum as string[];
  if (node.items) schema.items = toGeminiSchema(node.items as Record<string, unknown>);
  if (node.properties) {
    const props = node.properties as Record<string, Record<string, unknown>>;
    schema.properties = Object.fromEntries(Object.entries(props).map(([k, v]) => [k, toGeminiSchema(v)]));
    schema.propertyOrdering = Object.keys(props);
    schema.required = (node.required as string[]) ?? Object.keys(props);
  }
  return schema;
}

/** Mismo prompt editorial que OpenAI, adaptado a vídeo nativo con audio y ampliado con las reglas de corte. */
const GEMINI_BASE = BASE_PROMPT.replace(
  'Recibes la nota libre de un inmueble y fotogramas de un vídeo en bruto, cada uno con su timestamp en segundos.',
  'Recibes la nota libre de un inmueble y el VÍDEO COMPLETO en bruto, con su movimiento de cámara y el audio original del comercial.',
)
  .replace('basados en los timestamps de los fotogramas', 'medidos en la línea de tiempo del vídeo (segundos con decimales)')
  .replace('recorre TODOS los fotogramas', 'recorre TODO el vídeo, escuchando también el audio,')
  .concat(`

REGLAS DE VÍDEO NATIVO (prevalecen sobre las anteriores)
A. BLOQUES COMERCIALES: clip 1 = hook con el plano más impactante (2.0–3.0 s). Después, bloques lógicos de alto valor (p. ej. "Zona social" -> "Exterior / Atractivos" -> "Cocina" -> "Zona privada") en el orden que mejor venda ESTA vivienda, SOLO los que existan con planos limpios: ningún bloque ni "room_type" es una cuota que haya que cubrir. Apunta a 20–25 s (6–8 clips) cuando haya estancias principales y extras de valor (vestidor independiente, terraza o balcón habitable, piscina, bodega, chimenea, vistas) con planos limpios; baja a ~18 s (5 clips) solo si el bruto no da más material de calidad. Nunca relleno. Los clips de un bloque van seguidos; nunca intercales clips sueltos de otras estancias.
B. CONTINUIDAD: si el comercial graba dos estancias contiguas en un mismo movimiento fluido (salón -> terraza, cocina -> comedor), mantenlo como UN clip con "continuous_shot": true en lugar de partirlo, sin pasar del máximo de fotogramas de la familia (si es más largo, quédate con su mejor tramo).
C. CORTES LIMPIOS: prohibido empezar o terminar un clip durante un giro rápido (whip-pan), con desenfoque de movimiento, enfocando al suelo o cruzando el marco de una puerta. "start_sec" va cuando la cámara ya ha cruzado POR COMPLETO el marco de la puerta y la exposición automática se ha estabilizado (mira que no haya cambio de brillo al entrar luz de ventanas o del exterior, sobre todo en el hook), con la estancia ya estable en pantalla; nunca sobre una pared blanca de pasillo ni con una puerta ocupando un tercio del encuadre; "end_sec", justo antes de que gire bruscamente hacia la salida: descarta los últimos 0.3–0.5 s de cualquier giro hacia puertas o paredes, y si aun así el final gira, marca "ends_on_turn": true.
D. AUDIO: escucha lo que menciona el comercial (barbacoa, orientación, reforma reciente, piscina...). Inclúyelo en "value_inventory" (con el timestamp en que se ve o se menciona) y úsalo para titulares más precisos. Las zonas del QUALITY GATE que mencione (trastero, garaje, lavadero...) nunca entran en "value_inventory" ni en un clip: como mucho, en "end_card.details_line". Las cifras habladas NO sustituyen a la nota: "property" sigue saliendo solo de la nota.
E. TRANSICIONES: "cut" entre clips del mismo bloque o estancia; transiciones animadas (fade, dissolve, slide... de la familia) solo al saltar de un bloque comercial a otro.`);

/**
 * Prompt v2 (GEMINI_PROMPT_VERSION=v2): más corto y centrado en criterio visual y cobertura real del
 * inmueble. Lo mecánico (duraciones, bordes, topes por estancia, anti-monotonía, planos sin texto,
 * transiciones, cifras, clichés y precio) ya lo aplica el código (clips.ts, styles.ts, copy.ts, facts.ts),
 * así que aquí no se repite. Comparte con v1 lo que se añade después: catálogo musical, seguridad de la
 * nota y reglas de marca (buildSystemPrompt).
 */
const GEMINI_BASE_V2 = `Eres director de arte y montador de Reels/TikTok inmobiliarios en España. Recibes el VÍDEO COMPLETO en bruto de un inmueble (imagen, movimiento de cámara y audio del comercial), su duración y la nota del cliente. Devuelves el montaje del reel con el esquema JSON indicado; un sistema automático lo valida y lo renderiza.

REPARTO DE TAREAS
Tu trabajo es elegir los MEJORES planos del vídeo, cubrir bien el inmueble y escribir el copy. El sistema hace después lo mecánico: ajusta duraciones y bordes, evita solapes y cortes bruscos, limita repeticiones por estancia, reparte los planos sin texto, aplica las transiciones de cada estilo, corrige las cifras con la nota y quita clichés y precios de los clips. No recortes tu selección por miedo a esas reglas: céntrate en la calidad de imagen y en la cobertura.

1. VER EL VÍDEO ANTES DE MONTAR
Recorre el vídeo entero y localiza cada espacio distinto que aparece: salón, comedor, cocina, cada dormitorio, cada baño, terraza, piscina, jardín, fachada, vistas y extras (vestidor, bodega, sala de juegos, gimnasio...). Para cada uno busca su MEJOR ventana de 2–4 s, no la primera que aparece.
- "value_inventory": un elemento por cada espacio o atractivo con al menos una toma aprovechable; "timestamp_sec" en el instante en que mejor se ve; "hero": true para los 3–5 que más venden. Nombres descriptivos ("dormitorio 2 con ventanal", "baño con ducha de obra").
- "visual_highlights": lo que se ve y vende (piscina, vistas al mar, chimenea, jardín...).

2. CRITERIO VISUAL (prioridad máxima)
Un buen plano para un reel cumple la mayoría de esto:
- Encuadre amplio que enseña la estancia entera o su profundidad: desde una esquina o desde la puerta mirando hacia la ventana, con dos o tres paredes y el suelo a la vista.
- Luz natural: ventanas, terraza o exterior iluminados; exposición estable, sin zonas quemadas ni negras.
- Cámara quieta o con movimiento lento y continuo (avance suave, paneo lento); verticales rectas y horizonte nivelado.
- Un punto focal claro: vistas, chimenea, isla de cocina, cama vestida, lavabo de diseño, piscina.
- Estancia ordenada, sin personas, sin el operador ni su reflejo.
Descarta: cruces de puertas, esquinas cerradas, paredes vacías, barridos rápidos o desenfocados, contraluces oscuros, planos del suelo o del techo, primeros planos de muebles o enchufes, inodoros en primer término.
Dentro de una toma larga elige el tramo en que la imagen está mejor (máxima amplitud y luz, cámara ya estable), aunque esté a mitad de la toma. Un plano excelente vale más que dos regulares.

3. COBERTURA DEL INMUEBLE
- Incluye un clip por cada espacio habitable distinto que tenga al menos una toma aprovechable según el punto 2: zonas comunes, cocina, CADA dormitorio (también los secundarios), baños con buen punto focal, exteriores y extras de valor. Omite un espacio solo si todas sus tomas son malas.
- Número de clips orientativo según la duración del bruto: hasta 40 s, 5–7; de 40 a 60 s, 6–8; más de 60 s, 8–10, siempre que haya material bueno. Si el vídeo recorre más espacios de calidad, ve al rango alto.
- Un clip por espacio. El salón-comedor puede llevar dos si son ángulos claramente distintos. Varios exteriores solo si cada uno aporta algo diferente (piscina, vistas, fachada, porche); nunca varios patios o jardines parecidos.
- Nunca zonas de servicio o de paso: rellanos, portales y puertas de acceso, galerías y lavaderos, pasillos, cuartos técnicos, garajes y trasteros, salvo que la nota los pida. Excepción: una "galería acristalada" o un "patio interior" con valor visual claro (luminoso, cuidado, con encanto) sí pueden entrar; nómbralos así en "room" y márcalos "importance": "hero". Si no tienen ese valor, quedan fuera.
- "room" y "room_type" describen lo que el espacio ES de verdad: no llames "terraza" a un rellano ni "cocina" a un lavadero.

4. ORDEN Y RITMO
- Clip 1 (hook): el plano más espectacular del inmueble (vistas, piscina, fachada o el salón más luminoso), de 2 a 3 s.
- Después, un recorrido que venda esta vivienda en concreto, por bloques ("Zona social", "Cocina", "Exterior / Atractivos", "Zona privada", "Extras"); los clips de un mismo bloque van seguidos.
- Duración de cada clip: la de la familia elegida en el catálogo de estilos; los planos que más venden, en la parte alta del rango.
- Bordes limpios: "start_sec" cuando la cámara ya está dentro de la estancia y la exposición se ha estabilizado; "end_sec" antes de que la cámara gire hacia una puerta o una pared (si no puedes evitarlo, "ends_on_turn": true). "start_sec" y "end_sec" dentro del vídeo, en segundos de su línea de tiempo y con decimales.
- "continuous_shot": true si el clip es un movimiento fluido que enlaza dos espacios (salón → terraza).

5. DIRECCIÓN DE ARTE
- "visual_style": una familia del catálogo según el inmueble y su público:
${describeStylesForPrompt()}
- "hook_variant": "full_centered" (titular centrado desde el inicio), "clean_reveal_side" (0,5 s de imagen limpia y el titular entra por el lateral) o "quick_flash" (micro-corte al inicio; solo si el hook dura 2,4 s o más). Varíalo entre inmuebles.
- "music_mood" ("luxury_chill", "warm_acoustic" o "upbeat_modern"), "selected_music_id" (una pista del CATÁLOGO MUSICAL de la familia elegida, priorizando las [disponible]) y "music_reason" (una frase).
- Por clip: "block"; "importance" ("hero" en los planos que más venden, "standard" en el resto); "room_type" ("living", "kitchen", "bedroom", "bathroom", "exterior" u "other": etiqueta de lo que es el espacio); "transition_in" ("cut" dentro de un bloque, una transición de la familia al cambiar de bloque; el primer clip siempre "cut"); "text_layout" ("center_bold", "lower_third_left", "top_badge" o "clean_no_text") eligiendo el que no tape el punto focal y dejando sin texto los planos que impresionan por sí solos; "text_animation" ("fade_in", "slide_up" o "staggered").

6. COPY
- "hook_title" (máx. 4 palabras) y "caption" (máx. 5): titulares aspiracionales o arquitectónicos sobre lo que se VE en ese plano ("Luz que entra sin pedir permiso", "Cocinar mirando al salón"). Nada de clichés de anuncio ("totalmente equipada", "recién reformado", "con armarios", "baño completo"). "caption" es cadena vacía si el layout es "clean_no_text"; en el primer clip el titular que se muestra es "hook_title", así que su "caption" puede quedar vacío.
- "subtitle_detail" (máx. 4 palabras): un dato real y breve ("3 hab. · 95 m²", "Orientación sur"); cadena vacía si no aporta o si el clip es "clean_no_text".
- Precio, parking, trastero y todo lo que no se ve van solo en la tarjeta final.
- Escucha al comercial: lo que menciona y se ve (orientación, reforma, barbacoa) alimenta el inventario y los titulares.

7. DATOS Y CIERRE
- "property": solo lo que diga la nota: type (piso, ático, chalet...), operation (venta, alquiler...), price (número en euros), location, area_m2, rooms y bathrooms. Si un dato no aparece explícitamente en la nota, null; nunca lo inventes ni lo estimes. Las cifras habladas en el vídeo no sustituyen a la nota.
- "end_card": "headline" de hasta 6 palabras; "details_line" construida solo con los datos no nulos de "property" separados por " · " (p. ej. "350.000 € · 3 hab · 2 baños · 120 m²"), o cadena vacía si no hay datos, sin escribir nunca "Sin dato", "N/D" ni similares; "cta": llamada a la acción breve.`;

export type GeminiPromptVersion = 'v1' | 'v2';

/** GEMINI_PROMPT_VERSION: v1 (por defecto, el prompt de siempre) o v2 (criterio visual y cobertura). */
export function resolvePromptVersion(): { version: GeminiPromptVersion; warning: string | null } {
  const raw = (process.env.GEMINI_PROMPT_VERSION ?? '').trim().toLowerCase();
  if (!raw || raw === 'v1') return { version: 'v1', warning: null };
  if (raw === 'v2') return { version: 'v2', warning: null };
  return { version: 'v1', warning: `GEMINI_PROMPT_VERSION="${raw}" no es válido (v1 o v2): se usa v1.` };
}

export function buildGeminiPrompt(brand?: BrandConfig, forcedStyle?: VisualStyleId | null, version = resolvePromptVersion().version): string {
  return buildSystemPrompt(brand, forcedStyle, version === 'v2' ? GEMINI_BASE_V2 : GEMINI_BASE);
}

const MIME_BY_EXT: Record<string, string> = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' };

/** 2 fps hasta 90 s para detectar giros y desenfoques con más precisión; 1 fps (el de Gemini) en vídeos largos. */
function videoFps(duration: number): number {
  const fromEnv = Number(process.env.GEMINI_VIDEO_FPS);
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
  return duration <= 90 ? 2 : 1;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitUntilActive(ai: GoogleGenAI, file: GeminiFile, onPoll?: (state: string) => void): Promise<GeminiFile> {
  const deadline = Date.now() + FILE_TIMEOUT_MS;
  let current = file;
  while (current.state !== 'ACTIVE') {
    onPoll?.(String(current.state ?? 'PROCESSING'));
    if (current.state === 'FAILED') {
      throw new AppError('GEMINI_FILE_FAILED', 'Gemini no pudo procesar el vídeo. Prueba con otro archivo o conviértelo a MP4 (H.264).');
    }
    if (Date.now() > deadline) {
      throw new AppError('GEMINI_FILE_TIMEOUT', `Gemini tardó más de ${Math.round(FILE_TIMEOUT_MS / 1000)} s en procesar el vídeo. Inténtalo de nuevo.`);
    }
    await sleep(FILE_POLL_MS);
    current = await ai.files.get({ name: current.name! });
  }
  return current;
}

export interface GeminiOptions {
  brand?: BrandConfig;
  forcedStyle?: VisualStyleId | null;
  /** `fraction` (0–1) avanza dentro de la fase de Gemini para que la barra nunca parezca congelada. */
  onStep?: (step: string, fraction: number) => void;
}

/**
 * Subida, procesado y análisis pueden tardar minutos sin dar progreso: un "ticker" informa cada 2 s
 * del tiempo transcurrido y hace avanzar la fracción de forma asintótica dentro de su tramo.
 */
function startTicker(label: () => string, from: number, to: number, onStep?: GeminiOptions['onStep'], tau = 40) {
  const t0 = Date.now();
  const tick = () => {
    const secs = (Date.now() - t0) / 1000;
    onStep?.(`${label()} · ${Math.round(secs)} s`, from + (to - from) * (1 - Math.exp(-secs / tau)));
  };
  tick();
  const timer = setInterval(tick, 2000);
  return () => clearInterval(timer);
}

export async function analyzePropertyWithGemini(
  videoPath: string,
  propertyInfo: string,
  videoDuration: number,
  { brand, forcedStyle = null, onStep }: GeminiOptions = {},
): Promise<{ plan: ReelPlan; usage: TokenUsage; model: string; trace: AnalysisTrace }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new AppError('GEMINI_NOT_CONFIGURED', 'Falta GEMINI_API_KEY en el servidor.');
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  // GEMINI_BASE_URL solo para pruebas con un servidor simulado.
  const baseUrl = process.env.GEMINI_BASE_URL?.trim();
  const ai = new GoogleGenAI({ apiKey, ...(baseUrl ? { httpOptions: { baseUrl } } : {}) });
  const mimeType = MIME_BY_EXT[path.extname(videoPath).toLowerCase()] ?? 'video/mp4';

  let uploaded: GeminiFile | null = null;
  let phase: 'file' | 'generate' = 'file';
  let stopTicker = () => {};
  // Fase 0: tiempos por fase, solo para el registro de la ejecución.
  const timings: Record<string, number> = {};
  let t0 = Date.now();
  const lap = (name: string) => {
    timings[name] = Date.now() - t0;
    t0 = Date.now();
  };
  try {
    const mb = (statSync(videoPath).size / 1024 / 1024).toFixed(1);
    stopTicker = startTicker(() => `Subiendo vídeo a Gemini (${mb} MB)`, 0, 0.25, onStep, 30);
    uploaded = await ai.files.upload({ file: videoPath, config: { mimeType, displayName: path.basename(path.dirname(videoPath)) } });
    stopTicker();
    lap('upload');

    let state = 'PROCESSING';
    stopTicker = startTicker(() => `Gemini está procesando el vídeo (${state})`, 0.25, 0.5, onStep, 30);
    const active = await waitUntilActive(ai, uploaded, (s) => (state = s));
    stopTicker();
    lap('processing');

    phase = 'generate';
    stopTicker = startTicker(() => `Analizando el vídeo con Gemini (${model})`, 0.5, 1, onStep, 45);
    const thinking = resolveThinkingLevel();
    if (thinking.warning) console.warn(`[gemini] ${thinking.warning}`);
    let thinkingApplied = thinking.name;
    let thinkingRejected: string | null = null;
    const request = (level: ThinkingLevel | null) => ai.models.generateContent({
      model,
      contents: [
        {
          role: 'user',
          parts: [
            // El vídeo va antes del texto, como recomienda Google para entrada multimodal.
            { fileData: { fileUri: active.uri!, mimeType: active.mimeType ?? mimeType }, videoMetadata: { fps: videoFps(videoDuration) } },
            { text: `Duración total del vídeo: ${videoDuration.toFixed(2)} s.\n\n${wrapNote(propertyInfo)}` },
          ],
        },
      ],
      config: {
        systemInstruction: buildGeminiPrompt(brand, forcedStyle),
        responseMimeType: 'application/json',
        responseSchema: toGeminiSchema(REEL_SCHEMA),
        ...(level ? { thinkingConfig: { thinkingLevel: level } } : {}),
      },
    });
    let response;
    try {
      response = await request(thinking.level);
    } catch (err) {
      if (!thinking.level || !isThinkingRejection(err)) throw err;
      // Un nivel no admitido por el modelo no debe tumbar el trabajo: se repite sin nivel.
      thinkingRejected = thinking.name;
      thinkingApplied = null;
      console.warn(`[gemini] ${model} rechazó thinkingLevel=${thinking.name}; se repite con el nivel por defecto.`);
      response = await request(null);
    }

    stopTicker();
    lap('generate');
    const blocked = response.promptFeedback?.blockReason;
    if (blocked) throw new AppError('AI_REFUSAL', `Gemini bloqueó la petición (${blocked}).`);
    const text = response.text;
    if (!text) {
      const reason = response.candidates?.[0]?.finishReason;
      throw new AppError('AI_EMPTY', `Gemini no devolvió ningún plan de edición${reason ? ` (${reason})` : ''}. Inténtalo de nuevo.`);
    }

    const normalized = normalizePlan(parseJson(text), { briefing: propertyInfo });
    if (forcedStyle) normalized.visual_style = forcedStyle;
    const plan = applyBrandToPlan(normalized, brand);
    const u = response.usageMetadata;
    const usage: TokenUsage = {
      input_tokens: u?.promptTokenCount ?? 0,
      output_tokens: u?.candidatesTokenCount ?? 0,
      reasoning_tokens: u?.thoughtsTokenCount ?? 0,
      total_tokens: u?.totalTokenCount ?? 0,
      strategy: `gemini:${model}`,
      details: {
        cached_tokens: u?.cachedContentTokenCount ?? null,
        input_by_modality: byModality(u?.promptTokensDetails),
        cached_by_modality: byModality(u?.cacheTokensDetails),
      },
    };
    return {
      plan,
      usage,
      model,
      trace: {
        raw_text: text,
        timings_ms: timings,
        // Valores enviados (o no) a Gemini: la fase 0 los registra para comparar cambios futuros.
        request: {
          model,
          video_fps: videoFps(videoDuration),
          media_resolution: 'default (no se envía)',
          thinking_level: thinkingApplied ?? 'default (no se envía)',
          ...(thinkingRejected ? { thinking_level_rejected: thinkingRejected } : {}),
          // Gemini omite cachedContentTokenCount cuando no hay acierto de caché: 0 explícito para comparar.
          cached_content_tokens: u?.cachedContentTokenCount ?? 0,
          thoughts_tokens: u?.thoughtsTokenCount ?? 0,
          audio: 'incluido (vídeo original)',
          upload_bytes: statSync(videoPath).size,
          prompt_version: resolvePromptVersion().version,
          system_prompt_chars: buildGeminiPrompt(brand, forcedStyle).length,
        },
      },
    };
  } catch (err) {
    throw toGeminiError(err, model, phase);
  } finally {
    stopTicker();
    // Siempre se borra el vídeo remoto (aunque falle el análisis) para no acumular archivos en la cuenta.
    if (uploaded?.name) {
      await ai.files.delete({ name: uploaded.name }).catch((e: Error) => console.warn(`[gemini] no se pudo borrar ${uploaded?.name}: ${e.message}`));
    }
  }
}

function byModality(list: Array<{ modality?: string; tokenCount?: number }> | undefined): Record<string, number> | undefined {
  if (!list?.length) return undefined;
  return Object.fromEntries(list.map((d) => [String(d.modality ?? 'UNKNOWN'), d.tokenCount ?? 0]));
}

/**
 * Nivel de razonamiento (fase 1). Vacío = no se envía y Gemini usa el suyo (en gemini-3.8-flash, medium).
 * El razonamiento era > 90 % de los tokens de salida y ~2/3 del tiempo del análisis en la línea base.
 * "minimal" lo aceptan otros Flash pero gemini-3.8-flash no lo documenta: si la API lo rechaza, se
 * reintenta sin nivel.
 */
const THINKING_LEVELS: Record<string, ThinkingLevel> = {
  minimal: ThinkingLevel.MINIMAL,
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
};

export function resolveThinkingLevel(): { level: ThinkingLevel | null; name: string | null; warning: string | null } {
  const raw = (process.env.GEMINI_THINKING_LEVEL ?? '').trim().toLowerCase();
  if (!raw) return { level: null, name: null, warning: null };
  const level = THINKING_LEVELS[raw];
  if (!level) {
    return { level: null, name: null, warning: `GEMINI_THINKING_LEVEL="${raw}" no es válido (minimal, low, medium, high o vacío): se usa el nivel por defecto del modelo.` };
  }
  return { level, name: raw, warning: null };
}

/** 400 de Gemini por un nivel de razonamiento que el modelo no admite. */
function isThinkingRejection(err: unknown): boolean {
  return err instanceof ApiError && err.status === 400 && /thinking/i.test(err.message ?? '');
}

function toGeminiError(err: unknown, model: string, phase: 'file' | 'generate'): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof ApiError) {
    const msg = err.message ?? '';
    if (err.status === 400 && /api key|API_KEY_INVALID/i.test(msg))
      return new AppError('GEMINI_KEY_INVALID', 'La GEMINI_API_KEY del servidor no es válida.');
    if (err.status === 401 || err.status === 403) return new AppError('GEMINI_PERMISSION', 'La GEMINI_API_KEY no tiene permiso para usar la API de Gemini.');
    // Un 404 al subir o consultar el archivo no es un problema del modelo.
    if (err.status === 404 && phase === 'file') return new AppError('GEMINI_FILE_FAILED', 'Gemini no encontró el vídeo subido. Inténtalo de nuevo.');
    if (err.status === 404) return new AppError('MODEL_ACCESS', `El modelo ${model} no existe o ya no está disponible. Revisa GEMINI_MODEL.`);
    if (err.status === 413) return new AppError('FILE_TOO_LARGE', 'El vídeo supera el tamaño que acepta Gemini.');
    if (err.status === 429) return new AppError('RATE_LIMIT', 'Se ha agotado la cuota o el límite de peticiones de Gemini. Espera y reintenta.');
    if (err.status >= 500) return new AppError('AI_UNAVAILABLE', 'Gemini no está disponible ahora mismo. Inténtalo en unos minutos.');
    if (err.status === 400) return new AppError('AI_BAD_REQUEST', 'Gemini rechazó la petición (400). Prueba con otro vídeo.');
    return new AppError('AI_ERROR', `Error de Gemini (${err.status}). Inténtalo de nuevo.`);
  }
  return new AppError('AI_ERROR', 'Error inesperado al analizar el vídeo con Gemini.');
}
