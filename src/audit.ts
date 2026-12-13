import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/**
 * Auditoría del MP4 terminado (fase 2): una sola pasada de FFmpeg con blackdetect, freezedetect y
 * ebur128. Solo informa (avisos en el resumen y en run.json); nunca bloquea ni modifica el reel.
 *
 * - Negro: tramos ≥ 0.3 s casi negros (un corte mal hecho o un clip vacío).
 * - Congelado: tramos ≥ 1.5 s sin cambios fuera de la end card, que es estática a propósito.
 * - Sonoridad: integrada (LUFS), rango (LU) y pico verdadero (dBTP). Referencia de redes: −14 LUFS,
 *   pico ≤ −1 dBTP. Sin pista de audio se indica, sin aviso de error.
 */

const run = promisify(execFile);

export interface AuditResult {
  ok: boolean;
  duration_ms: number;
  black: Array<{ start: number; end: number }>;
  freeze: Array<{ start: number; end: number }>;
  loudness: { integrated_lufs: number | null; range_lu: number | null; true_peak_dbtp: number | null } | null;
  warnings: string[];
  error?: string;
}

const LOUDNESS = { min: -20, max: -9, peak: -1 };

function intervals(stderr: string, kind: 'black' | 'freeze'): Array<{ start: number; end: number }> {
  if (kind === 'black') {
    return [...stderr.matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)/g)].map((m) => ({ start: Number(m[1]), end: Number(m[2]) }));
  }
  const starts = [...stderr.matchAll(/lavfi\.freezedetect\.freeze_start:\s*([\d.]+)/g)].map((m) => Number(m[1]));
  const ends = [...stderr.matchAll(/lavfi\.freezedetect\.freeze_end:\s*([\d.]+)/g)].map((m) => Number(m[1]));
  return starts.map((start, i) => ({ start, end: ends[i] ?? Number.NaN }));
}

const lastNumber = (stderr: string, re: RegExp): number | null => {
  const all = [...stderr.matchAll(re)];
  const n = all.length ? Number(all[all.length - 1][1]) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

export async function auditReel(file: string, opts: { duration: number; endCardSec: number; hasAudio: boolean; silentByChoice?: boolean }): Promise<AuditResult> {
  const started = Date.now();
  const r = (s: number) => Math.round(s * 100) / 100;
  // Análisis a 360 px de ancho: suficiente para negro y congelados, y mucho más rápido que a 1080.
  const vf = 'scale=360:-2,blackdetect=d=0.3:pix_th=0.10,freezedetect=n=-60dB:d=1.5';
  const args = ['-hide_banner', '-nostdin', '-v', 'info', '-i', file, '-vf', vf];
  if (opts.hasAudio) args.push('-af', 'ebur128=peak=true');
  args.push('-f', 'null', '-');
  try {
    const { stderr } = await run('ffmpeg', args, { maxBuffer: 64 * 1024 * 1024, timeout: 180_000 });
    const endCardStart = Math.max(0, opts.duration - opts.endCardSec);
    const black = intervals(stderr, 'black').map((b) => ({ start: r(b.start), end: r(b.end) }));
    const freeze = intervals(stderr, 'freeze')
      .map((f) => ({ start: r(f.start), end: r(Number.isFinite(f.end) ? f.end : opts.duration) }))
      // La end card es estática a propósito (fondo desenfocado y texto quieto): no cuenta como congelado.
      .filter((f) => f.start < endCardStart - 0.1);

    let loudness: AuditResult['loudness'] = null;
    if (opts.hasAudio) {
      const summary = stderr.slice(stderr.lastIndexOf('Summary:'));
      loudness = {
        integrated_lufs: lastNumber(summary, /I:\s+(-?[\d.]+)\s+LUFS/g),
        range_lu: lastNumber(summary, /LRA:\s+(-?[\d.]+)\s+LU/g),
        true_peak_dbtp: lastNumber(summary, /Peak:\s+(-?[\d.]+|-inf)\s+dBFS/g),
      };
    }

    const warnings: string[] = [];
    for (const b of black) warnings.push(`Tramo en negro de ${r(b.end - b.start)} s en ${b.start}–${b.end} s.`);
    for (const f of freeze) warnings.push(`Imagen congelada ${r(f.end - f.start)} s en ${f.start}–${f.end} s.`);
    if (!opts.hasAudio && !opts.silentByChoice) warnings.push('El reel no lleva audio (no hay música disponible).');
    else if (loudness?.integrated_lufs != null) {
      const I = loudness.integrated_lufs;
      if (I < LOUDNESS.min) warnings.push(`Volumen bajo: ${I} LUFS (referencia de redes −14).`);
      if (I > LOUDNESS.max) warnings.push(`Volumen alto: ${I} LUFS (referencia de redes −14).`);
      if (loudness.true_peak_dbtp != null && loudness.true_peak_dbtp > LOUDNESS.peak) {
        warnings.push(`Pico de audio de ${loudness.true_peak_dbtp} dBTP: puede saturar (máximo recomendado −1).`);
      }
    }
    return { ok: warnings.length === 0, duration_ms: Date.now() - started, black, freeze, loudness, warnings };
  } catch (err) {
    return {
      ok: false,
      duration_ms: Date.now() - started,
      black: [],
      freeze: [],
      loudness: null,
      warnings: ['No se pudo auditar el MP4 final.'],
      error: (err as Error).message.slice(0, 300),
    };
  }
}
