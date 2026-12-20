import { END_CARD_FRAMES, FPS } from '@reels/core';
import { type ToolRunner, runTool } from './run.js';

export interface TimeRange {
  startSec: number;
  endSec: number;
}

export interface AuditReport {
  black: TimeRange[];
  freeze: TimeRange[];
  integratedLufs: number | null;
  truePeakDbtp: number | null;
  warnings: string[];
}

/** Auditoría en una pasada a 360 px: negros, congelados y sonoridad EBU R128. */
export function auditArgs(input: string, hasAudio: boolean): string[] {
  const args = [
    '-hide_banner',
    '-nostats',
    '-i',
    input,
    '-vf',
    'scale=360:-2,blackdetect=d=0.3:pix_th=0.10,freezedetect=n=-60dB:d=1.5',
  ];
  if (hasAudio) args.push('-af', 'ebur128=peak=true');
  args.push('-f', 'null', '-');
  return args;
}

function num(re: RegExp, text: string): number | null {
  const m = text.match(re);
  return m ? Number(m[1]) : null;
}

/**
 * Interpreta la salida de la auditoría. Solo informa: nunca bloquea la entrega.
 * Los congelados dentro de la end card (últimos 3 s) son esperables y se ignoran.
 */
export function parseAudit(stderr: string, durationSec: number): AuditReport {
  const black = [...stderr.matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)/g)].map((m) => ({
    startSec: Number(m[1]),
    endSec: Number(m[2]),
  }));
  const starts = [...stderr.matchAll(/freeze_start: ([\d.]+)/g)].map((m) => Number(m[1]));
  const ends = [...stderr.matchAll(/freeze_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  const endCardStart = durationSec - END_CARD_FRAMES / FPS;
  const freeze = starts
    .map((s, i) => ({ startSec: s, endSec: ends[i] ?? durationSec }))
    .filter((r) => r.startSec < endCardStart - 0.1);

  const summary = stderr.slice(stderr.lastIndexOf('Summary:'));
  const integratedLufs = stderr.includes('Summary:') ? num(/I:\s+(-?[\d.]+) LUFS/, summary) : null;
  const truePeakDbtp = stderr.includes('Summary:') ? num(/Peak:\s+(-?[\d.]+) dBFS/, summary) : null;

  const warnings: string[] = [];
  for (const b of black)
    warnings.push(`auditoría: negro de ${b.startSec.toFixed(2)}s a ${b.endSec.toFixed(2)}s`);
  for (const f of freeze)
    warnings.push(
      `auditoría: imagen congelada de ${f.startSec.toFixed(2)}s a ${f.endSec.toFixed(2)}s`,
    );
  if (integratedLufs !== null && Math.abs(integratedLufs - -14) > 1.5) {
    warnings.push(`auditoría: sonoridad ${integratedLufs} LUFS (objetivo -14)`);
  }
  if (truePeakDbtp !== null && truePeakDbtp > -1)
    warnings.push(`auditoría: pico ${truePeakDbtp} dBTP (> -1)`);
  return { black, freeze, integratedLufs, truePeakDbtp, warnings };
}

export async function auditReel(
  input: string,
  durationSec: number,
  hasAudio: boolean,
  runner: ToolRunner = runTool,
): Promise<AuditReport> {
  const { stderr } = await runner('ffmpeg', auditArgs(input, hasAudio), { timeoutMs: 300_000 });
  return parseAudit(stderr, durationSec);
}
