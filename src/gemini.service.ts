import path from 'node:path';
import { statSync } from 'node:fs';
import { ApiError, GoogleGenAI, ThinkingLevel, Type, type Schema, type File as GeminiFile } from '@google/genai';
import type { BrandConfig } from './brand';
import { wrapNote } from './note';
import type { VisualStyleId } from './styles';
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

export function buildGeminiPrompt(brand?: BrandConfig, forcedStyle?: VisualStyleId | null): string {
  return buildSystemPrompt(brand, forcedStyle, GEMINI_BASE);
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
