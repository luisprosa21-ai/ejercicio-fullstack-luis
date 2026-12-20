import { GoogleGenAI, ThinkingLevel, type Part } from '@google/genai';
import { geminiResponseSchema, reviewResponseSchema, type TokenUsage } from '@reels/core';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  AiError,
  type PlanRequest,
  type PlanResponse,
  type Planner,
  type ReviewRequest,
} from './planner.js';

/** Subconjunto del SDK que usamos (permite inyectar un doble en tests). */
export interface GeminiClient {
  files: {
    upload(p: {
      file: string;
      config: { mimeType: string };
    }): Promise<{ name?: string; uri?: string; mimeType?: string; state?: string }>;
    get(p: { name: string }): Promise<{
      name?: string;
      uri?: string;
      mimeType?: string;
      state?: string;
      error?: { message?: string };
    }>;
    delete(p: { name: string }): Promise<unknown>;
  };
  models: {
    generateContent(p: {
      model: string;
      contents: { role: string; parts: Part[] }[];
      config: Record<string, unknown>;
    }): Promise<GeminiResponse>;
  };
}

/** Lo que leemos de la respuesta de `generateContent`. */
export interface GeminiResponse {
  text?: string | undefined;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
  };
  candidates?: { finishReason?: string }[];
}

export function toTokenUsage(meta: GeminiResponse['usageMetadata']): TokenUsage | undefined {
  if (!meta) return undefined;
  const promptTokens = meta.promptTokenCount ?? 0;
  const outputTokens = meta.candidatesTokenCount ?? 0;
  const thoughtsTokens = meta.thoughtsTokenCount ?? 0;
  return {
    promptTokens,
    outputTokens,
    thoughtsTokens,
    totalTokens: meta.totalTokenCount ?? promptTokens + outputTokens + thoughtsTokens,
  };
}

export const THINKING_LEVELS = ['minimal', 'low', 'medium', 'high'] as const;
export type ThinkingLevelName = (typeof THINKING_LEVELS)[number];

export interface GeminiOptions {
  apiKey?: string;
  model: string;
  thinkingLevel?: ThinkingLevelName | undefined;
  /** FPS de muestreo del vídeo; por defecto 2 fps (≤ 90 s) o 1 fps (> 90 s). */
  videoFps?: number | undefined;
  fileTimeoutMs?: number;
  pollIntervalMs?: number;
  /** Modelo de la revisión editorial (pasada 2); por defecto el mismo que la pasada 1. */
  reviewModel?: string | undefined;
  /**
   * Tope de salida de la revisión. Los tokens de razonamiento cuentan dentro: con un modelo que
   * no admite `minimal`, `low` gasta ~800 tokens pensando, así que 512 cortaría la respuesta.
   */
  reviewMaxOutputTokens?: number;
  client?: GeminiClient;
}

export function videoFps(durationSec: number, override?: number): number {
  if (override && override > 0) return override;
  return durationSec <= 90 ? 2 : 1;
}

const THINKING: Record<ThinkingLevelName, ThinkingLevel> = {
  minimal: ThinkingLevel.MINIMAL,
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
};

function isThinkingRejection(err: unknown): boolean {
  const e = err as { status?: number; message?: string };
  return (e.status === 400 || /\b400\b/.test(e.message ?? '')) && /thinking/i.test(e.message ?? '');
}

/**
 * Planner con Gemini nativo:
 * - vídeo: Files API (upload → espera ACTIVE → generateContent → delete en finally);
 * - fotos: multimodal directo con `inlineData` y etiqueta "Foto N" antes de cada imagen.
 * La salida se fuerza con `responseJsonSchema` generado desde Zod.
 */
export function createGeminiPlanner(opts: GeminiOptions): Planner {
  const client: GeminiClient =
    opts.client ?? (new GoogleGenAI({ apiKey: opts.apiKey ?? '' }) as unknown as GeminiClient);
  const fileTimeoutMs = opts.fileTimeoutMs ?? 180_000;
  const pollIntervalMs = opts.pollIntervalMs ?? 2000;
  /** Niveles de thinking que cada modelo ya ha rechazado (evita repetir el 400). */
  const rejectedLevels = new Set<string>();

  async function waitUntilActive(name: string, signal?: AbortSignal) {
    const deadline = Date.now() + fileTimeoutMs;
    for (;;) {
      const file = await client.files.get({ name });
      if (file.state === 'ACTIVE') return file;
      if (file.state === 'FAILED') {
        throw new AiError(
          'AI_FILE_FAILED',
          `Gemini no pudo procesar el vídeo: ${file.error?.message ?? 'FAILED'}`,
        );
      }
      if (Date.now() > deadline)
        throw new AiError('AI_TIMEOUT', `El vídeo no pasó a ACTIVE en ${fileTimeoutMs} ms`);
      await sleep(pollIntervalMs, undefined, signal ? { signal } : undefined);
    }
  }

  async function call(
    model: string,
    parts: Part[],
    baseConfig: Record<string, unknown>,
    thinkingLevel: ThinkingLevelName | undefined,
  ): Promise<GeminiResponse> {
    const run = (level: ThinkingLevelName | undefined) =>
      client.models.generateContent({
        model,
        contents: [{ role: 'user', parts }],
        config: level
          ? { ...baseConfig, thinkingConfig: { thinkingLevel: THINKING[level] } }
          : baseConfig,
      });
    try {
      // Si el modelo rechaza `minimal` se prueba `low` (sin thinkingConfig el modelo razona sin
      // tope y agota maxOutputTokens); solo al final se omite thinkingConfig.
      const levels: (ThinkingLevelName | undefined)[] = thinkingLevel
        ? thinkingLevel === 'minimal'
          ? ['minimal', 'low', undefined]
          : [thinkingLevel, undefined]
        : [undefined];
      for (const level of levels) {
        if (level && rejectedLevels.has(`${model}:${level}`)) continue;
        try {
          return await run(level);
        } catch (err) {
          if (!level || !isThinkingRejection(err)) throw err;
          rejectedLevels.add(`${model}:${level}`);
        }
      }
      throw new AiError('AI_REQUEST', 'Ningún nivel de razonamiento admitido por el modelo');
    } catch (err) {
      if (err instanceof AiError) throw err;
      throw new AiError('AI_REQUEST', `Error en la llamada a Gemini: ${(err as Error).message}`, {
        cause: err,
      });
    }
  }

  function generate(parts: Part[], req: PlanRequest): Promise<GeminiResponse> {
    return call(
      opts.model,
      parts,
      {
        systemInstruction: req.prompt.system,
        responseMimeType: 'application/json',
        responseJsonSchema: geminiResponseSchema(req.media.kind),
      },
      opts.thinkingLevel,
    );
  }

  function parseJson(res: GeminiResponse, model: string): PlanResponse {
    const text = res.text ?? '';
    if (!text.trim()) throw new AiError('AI_EMPTY', 'Gemini devolvió una respuesta vacía');
    const usage = toTokenUsage(res.usageMetadata);
    try {
      return { raw: JSON.parse(text) as unknown, model, ...(usage ? { usage } : {}) };
    } catch (err) {
      throw new AiError('AI_INVALID_JSON', 'Gemini devolvió JSON inválido', { cause: err });
    }
  }

  return {
    async generate(req: PlanRequest): Promise<PlanResponse> {
      let res: GeminiResponse;
      if (req.media.kind === 'video') {
        const uploaded = await client.files.upload({
          file: req.media.path,
          config: { mimeType: req.media.mimeType },
        });
        if (!uploaded.name)
          throw new AiError('AI_FILE_FAILED', 'La subida a Gemini no devolvió nombre de fichero');
        try {
          const file = await waitUntilActive(uploaded.name, req.signal);
          res = await generate(
            [
              {
                fileData: {
                  fileUri: file.uri ?? '',
                  mimeType: file.mimeType ?? req.media.mimeType,
                },
                videoMetadata: { fps: videoFps(req.media.durationSec, opts.videoFps) },
              },
              { text: req.prompt.user },
            ],
            req,
          );
        } finally {
          await client.files.delete({ name: uploaded.name }).catch(() => undefined);
        }
      } else {
        const parts: Part[] = [];
        for (const [i, photo] of req.media.photos.entries()) {
          parts.push({ text: `Foto ${i}` });
          parts.push({
            inlineData: {
              mimeType: photo.mimeType,
              data: (await readFile(photo.path)).toString('base64'),
            },
          });
        }
        parts.push({ text: req.prompt.user });
        res = await generate(parts, req);
      }
      return parseJson(res, opts.model);
    },

    /**
     * Pasada 2: solo texto (vista compacta del plan), salida delta con schema Zod,
     * razonamiento mínimo y `maxOutputTokens` acotado. Una respuesta cortada por el tope
     * se rechaza (AI_TRUNCATED) para que el pipeline siga con el plan original.
     */
    async review(req: ReviewRequest): Promise<PlanResponse> {
      const model = opts.reviewModel ?? opts.model;
      const res = await call(
        model,
        [{ text: req.prompt.user }],
        {
          systemInstruction: req.prompt.system,
          responseMimeType: 'application/json',
          responseJsonSchema: reviewResponseSchema(),
          maxOutputTokens: opts.reviewMaxOutputTokens ?? 2048,
          ...(req.signal ? { abortSignal: req.signal } : {}),
        },
        'minimal',
      );
      if (res.candidates?.[0]?.finishReason === 'MAX_TOKENS') {
        throw new AiError('AI_TRUNCATED', 'La revisión superó maxOutputTokens');
      }
      return parseJson(res, model);
    },
  };
}
