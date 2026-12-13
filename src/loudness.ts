import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';

/**
 * Normalización de sonoridad del reel final (fase 3) al estándar de Reels/TikTok: −14 LUFS integrados y
 * pico verdadero ≤ −1 dBTP. Se aplica sobre el MP4 terminado, así sirve igual para Remotion y FFmpeg:
 * - pasada 1: loudnorm mide la sonoridad real de la mezcla (música con fundidos, en bucle...);
 * - pasada 2: loudnorm con esas medidas y linear=true aplica una ganancia constante (sin bombeo) y solo
 *   limita si hace falta para respetar el pico;
 * - el vídeo se copia tal cual (-c:v copy): mismos fotogramas, misma duración, cero pérdida.
 * El objetivo de pico es −1.5 dBTP para dejar margen a la codificación AAC, que puede subir unas décimas
 * los picos entre muestras; la auditoría posterior (ebur128) comprueba el resultado real (≤ −1).
 */

const run = promisify(execFile);

export const LOUDNESS_TARGET = { integrated: -14, truePeak: -1.5, range: 11 };

export interface LoudnessResult {
  applied: boolean;
  /** Medidas de la mezcla antes de normalizar (LUFS, dBTP, LU). */
  before: { integrated: number; true_peak: number; range: number } | null;
  /** Ganancia aplicada (dB) según loudnorm. */
  gain_db: number | null;
  duration_ms: number;
  reason?: string;
}

async function hasAudio(file: string): Promise<boolean> {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', file]);
  return stdout.trim().length > 0;
}

function parseLoudnormJson(stderr: string): Record<string, string> | null {
  const end = stderr.lastIndexOf('}');
  const start = stderr.lastIndexOf('{', end);
  if (start < 0 || end < 0) return null;
  try {
    return JSON.parse(stderr.slice(start, end + 1)) as Record<string, string>;
  } catch {
    return null;
  }
}

export async function normalizeLoudness(file: string): Promise<LoudnessResult> {
  const started = Date.now();
  const done = (r: Omit<LoudnessResult, 'duration_ms'>): LoudnessResult => ({ ...r, duration_ms: Date.now() - started });
  try {
    if (!(await hasAudio(file))) return done({ applied: false, before: null, gain_db: null, reason: 'sin pista de audio' });

    const { integrated: I, truePeak: TP, range: LRA } = LOUDNESS_TARGET;
    const base = `loudnorm=I=${I}:TP=${TP}:LRA=${LRA}`;
    const { stderr } = await run(
      'ffmpeg',
      ['-hide_banner', '-nostdin', '-i', file, '-map', '0:a:0', '-af', `${base}:print_format=json`, '-f', 'null', '-'],
      { maxBuffer: 16 * 1024 * 1024, timeout: 180_000 },
    );
    const m = parseLoudnormJson(stderr);
    const measured = m ? Number(m.input_i) : Number.NaN;
    if (!m || !Number.isFinite(measured) || measured < -70) {
      return done({ applied: false, before: null, gain_db: null, reason: 'audio en silencio o no medible' });
    }
    const before = { integrated: Number(m.input_i), true_peak: Number(m.input_tp), range: Number(m.input_lra) };

    const tmp = `${file}.loudnorm.mp4`;
    const filter =
      `${base}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}` +
      `:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true:print_format=summary`;
    await run(
      'ffmpeg',
      [
        '-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-i', file,
        '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy',
        // loudnorm trabaja a 192 kHz internamente: se vuelve a 48 kHz para el AAC de redes.
        '-af', `${filter},aresample=48000`, '-c:a', 'aac', '-b:a', '192k',
        // La pista de audio no puede alargar el vídeo: misma duración exacta que el original.
        '-shortest', '-movflags', '+faststart', tmp,
      ],
      { maxBuffer: 16 * 1024 * 1024, timeout: 180_000 },
    );
    await fs.rename(tmp, file);
    return done({ applied: true, before, gain_db: Math.round((I - before.integrated) * 10) / 10 });
  } catch (err) {
    await fs.rm(`${file}.loudnorm.mp4`, { force: true }).catch(() => {});
    return done({ applied: false, before: null, gain_db: null, reason: `fallo al normalizar: ${(err as Error).message.slice(0, 200)}` });
  }
}
