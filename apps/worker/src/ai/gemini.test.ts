import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGeminiPlanner, videoFps, type GeminiClient } from './gemini.js';
import { AiError } from './planner.js';

const prompt = { system: 'SYS', user: 'USER', version: '2.0.0' };

function fakeClient(
  overrides: Partial<{ states: string[]; text: string; failThinking: boolean }> = {},
) {
  const calls: { method: string; arg: unknown }[] = [];
  const states = [...(overrides.states ?? ['PROCESSING', 'ACTIVE'])];
  const client: GeminiClient = {
    files: {
      async upload(p) {
        calls.push({ method: 'upload', arg: p });
        return {
          name: 'files/abc',
          uri: 'https://g/files/abc',
          mimeType: 'video/mp4',
          state: 'PROCESSING',
        };
      },
      async get(p) {
        calls.push({ method: 'get', arg: p });
        return {
          name: 'files/abc',
          uri: 'https://g/files/abc',
          mimeType: 'video/mp4',
          state: states.shift() ?? 'ACTIVE',
        };
      },
      async delete(p) {
        calls.push({ method: 'delete', arg: p });
        return {};
      },
    },
    models: {
      async generateContent(p) {
        calls.push({ method: 'generate', arg: p });
        if (overrides.failThinking && 'thinkingConfig' in p.config) {
          throw Object.assign(new Error('400 thinking_level is not supported'), { status: 400 });
        }
        return { text: overrides.text ?? '{"ok":true}' };
      },
    },
  };
  return { client, calls };
}

describe('createGeminiPlanner', () => {
  it('vídeo: sube, espera ACTIVE, genera con schema Zod y borra el fichero', async () => {
    const { client, calls } = fakeClient();
    const planner = createGeminiPlanner({ model: 'gemini-test', client, pollIntervalMs: 1 });
    const res = await planner.generate({
      media: { kind: 'video', path: '/v.mp4', mimeType: 'video/mp4', durationSec: 40 },
      prompt,
    });
    expect(res).toEqual({ raw: { ok: true }, model: 'gemini-test' });
    expect(calls.map((c) => c.method)).toEqual(['upload', 'get', 'get', 'generate', 'delete']);
    const gen = calls.find((c) => c.method === 'generate')!.arg as {
      contents: { parts: Record<string, unknown>[] }[];
      config: Record<string, unknown>;
    };
    expect(gen.config.systemInstruction).toBe('SYS');
    expect(gen.config.responseMimeType).toBe('application/json');
    expect((gen.config.responseJsonSchema as { properties: object }).properties).toHaveProperty(
      'clips',
    );
    expect(gen.contents[0]!.parts[0]).toMatchObject({ videoMetadata: { fps: 2 } });
    expect(gen.contents[0]!.parts[1]).toEqual({ text: 'USER' });
  });

  it('borra el fichero remoto aunque falle el procesado', async () => {
    const { client, calls } = fakeClient({ states: ['FAILED'] });
    const planner = createGeminiPlanner({ model: 'm', client, pollIntervalMs: 1 });
    await expect(
      planner.generate({
        media: { kind: 'video', path: '/v.mp4', mimeType: 'video/mp4', durationSec: 5 },
        prompt,
      }),
    ).rejects.toMatchObject({ code: 'AI_FILE_FAILED' });
    expect(calls.at(-1)?.method).toBe('delete');
  });

  it('fotos: multimodal directo con etiqueta antes de cada imagen', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gemini-'));
    const photo = join(dir, 'a.jpg');
    writeFileSync(photo, Buffer.from([0xff, 0xd8, 0xff]));
    const { client, calls } = fakeClient();
    await createGeminiPlanner({ model: 'm', client }).generate({
      media: {
        kind: 'photos',
        photos: [
          { path: photo, mimeType: 'image/jpeg' },
          { path: photo, mimeType: 'image/jpeg' },
        ],
      },
      prompt,
    });
    const parts = (
      calls.find((c) => c.method === 'generate')!.arg as {
        contents: { parts: Record<string, unknown>[] }[];
      }
    ).contents[0]!.parts;
    expect(parts.map((p) => Object.keys(p)[0])).toEqual([
      'text',
      'inlineData',
      'text',
      'inlineData',
      'text',
    ]);
    expect(parts[2]).toEqual({ text: 'Foto 1' });
    expect(calls.some((c) => c.method === 'upload')).toBe(false);
  });

  it('reintenta sin thinkingConfig si la API lo rechaza con 400', async () => {
    const { client, calls } = fakeClient({ failThinking: true });
    await createGeminiPlanner({ model: 'm', client, thinkingLevel: 'low' }).generate({
      media: { kind: 'photos', photos: [] },
      prompt,
    });
    expect(calls.filter((c) => c.method === 'generate')).toHaveLength(2);
  });

  it('JSON inválido produce AiError tipado', async () => {
    const { client } = fakeClient({ text: 'no json' });
    const err = await createGeminiPlanner({ model: 'm', client })
      .generate({ media: { kind: 'photos', photos: [] }, prompt })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiError);
    expect((err as AiError).code).toBe('AI_INVALID_JSON');
  });

  it('fps de muestreo según duración', () => {
    expect(videoFps(60)).toBe(2);
    expect(videoFps(120)).toBe(1);
    expect(videoFps(120, 3)).toBe(3);
  });
});
