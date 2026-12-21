import { type ToolRunner, ToolkitError, runTool } from './run.js';

/** Objetivo de sonoridad para redes: -14 LUFS, pico -1.5 dBTP (queda ≤ -1 dBTP tras AAC). */
export const LOUDNESS_TARGET = { I: -14, TP: -1.5, LRA: 11 } as const;

export interface LoudnormMeasurement {
  input_i: string;
  input_tp: string;
  input_lra: string;
  input_thresh: string;
  target_offset: string;
}

const base = `loudnorm=I=${LOUDNESS_TARGET.I}:TP=${LOUDNESS_TARGET.TP}:LRA=${LOUDNESS_TARGET.LRA}`;

export function loudnormMeasureArgs(input: string): string[] {
  return [
    '-hide_banner',
    '-nostats',
    '-i',
    input,
    '-vn',
    '-af',
    `${base}:print_format=json`,
    '-f',
    'null',
    '-',
  ];
}

/** Extrae el bloque JSON que loudnorm imprime al final de stderr. */
export function parseLoudnorm(stderr: string): LoudnormMeasurement {
  const start = stderr.lastIndexOf('{');
  const end = stderr.lastIndexOf('}');
  if (start < 0 || end < start)
    throw new ToolkitError('ffmpeg', 0, stderr.slice(-500), 'loudnorm no devolvió medición');
  const m = JSON.parse(stderr.slice(start, end + 1)) as Partial<LoudnormMeasurement>;
  for (const k of ['input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset'] as const) {
    if (typeof m[k] !== 'string' || !Number.isFinite(Number(m[k]))) {
      throw new ToolkitError('ffmpeg', 0, stderr.slice(-500), `loudnorm: medición inválida (${k})`);
    }
  }
  return m as LoudnormMeasurement;
}

/** Segunda pasada lineal + aresample a 48 kHz (revierte el sobremuestreo interno a 192 kHz). */
export function loudnormApplyArgs(input: string, output: string, m: LoudnormMeasurement): string[] {
  const filter =
    `${base}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}` +
    `:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true:print_format=summary,aresample=48000`;
  return [
    '-y',
    '-v',
    'error',
    '-i',
    input,
    '-af',
    filter,
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '48000',
    '-shortest',
    '-movflags',
    '+faststart',
    output,
  ];
}

export async function normalizeLoudness(
  input: string,
  output: string,
  runner: ToolRunner = runTool,
): Promise<LoudnormMeasurement> {
  const { stderr } = await runner('ffmpeg', loudnormMeasureArgs(input), { timeoutMs: 300_000 });
  const measured = parseLoudnorm(stderr);
  await runner('ffmpeg', loudnormApplyArgs(input, output, measured), { timeoutMs: 300_000 });
  return measured;
}
