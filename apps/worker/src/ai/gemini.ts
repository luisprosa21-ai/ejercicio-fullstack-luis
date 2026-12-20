import { GoogleGenAI, ThinkingLevel, type Part } from '@google/genai';
import { geminiResponseSchema } from '@reels/core';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { AiError, type PlanRequest, type PlanResponse, type Planner } from './planner.js';

/** Subconjunto del SDK que usamos (permite inyectar un doble en tests). */
export interface GeminiClient {
  files: {
    upload(p: {
      file: string;
      config: { mimeType: string };
    }): Promise<{ name?: string; uri?: string; mimeType?: string; state?: string }>;
    get(p: {
      name: string;
    }): Promise<{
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
    }): Promise<{ text?: string | undefined }>;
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

  async function generate(parts: Part[], req: PlanRequest): Promise<string> {
    const baseConfig: Record<string, unknown> = {
      systemInstruction: req.prompt.system,
      responseMimeType: 'application/json',
      responseJsonSchema: geminiResponseSchema(req.media.kind),
    };
    const call = (config: Record<string, unknown>) =>
      client.models.generateContent({
        model: opts.model,
        contents: [{ role: 'user', parts }],
        config,
      });
    try {
      const config = opts.thinkingLevel
        ? { ...baseConfig, thinkingConfig: { thinkingLevel: THINKING[opts.thinkingLevel] } }
        : baseConfig;
      try {
        return (await call(config)).text ?? '';
      } catch (err) {
        if (opts.thinkingLevel && isThinkingRejection(err))
          return (await call(baseConfig)).text ?? '';
        throw err;
      }
    } catch (err) {
      if (err instanceof AiError) throw err;
      throw new AiError('AI_REQUEST', `Error en la llamada a Gemini: ${(err as Error).message}`, {
        cause: err,
      });
    }
  }

  return {
    async generate(req: PlanRequest): Promise<PlanResponse> {
      let text: string;
      if (req.media.kind === 'video') {
        const uploaded = await client.files.upload({
          file: req.media.path,
          config: { mimeType: req.media.mimeType },
        });
        if (!uploaded.name)
          throw new AiError('AI_FILE_FAILED', 'La subida a Gemini no devolvió nombre de fichero');
        try {
          const file = await waitUntilActive(uploaded.name, req.signal);
          text = await generate(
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
        text = await generate(parts, req);
      }
      if (!text.trim()) throw new AiError('AI_EMPTY', 'Gemini devolvió una respuesta vacía');
      try {
        return { raw: JSON.parse(text) as unknown, model: opts.model };
      } catch (err) {
        throw new AiError('AI_INVALID_JSON', 'Gemini devolvió JSON inválido', { cause: err });
      }
    },
  };
}
