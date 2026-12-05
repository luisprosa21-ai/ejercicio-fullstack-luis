import type { Transition, XfadeTransition } from './styles';

export const FPS = 30;

export interface TimelineSegment {
  /** Fotogramas reales del segmento ya renderizado. */
  frames: number;
  /** Cómo entra este segmento (el primero se ignora). */
  transitionIn: Transition;
  /** Duración deseada del xfade de entrada, en segundos. */
  xfadeSec: number;
}

export type TimelinePiece =
  | { kind: 'body'; segment: number; startFrame: number; endFrame: number }
  | { kind: 'xfade'; from: number; to: number; transition: XfadeTransition; frames: number };

export interface Timeline {
  pieces: TimelinePiece[];
  /** Fotogramas de solape de la entrada de cada segmento (0 = corte). */
  overlap: number[];
  totalFrames: number;
}

/**
 * Plan exacto del montaje en fotogramas. Los xfade se cuantizan a fotogramas enteros (p. ej. 0.25 s -> 8)
 * para que el offset acumulado no derive, y se limitan a 1/3 del segmento más corto implicado
 * para que cada segmento conserve siempre un tramo propio.
 */
export function planTimeline(segments: TimelineSegment[]): Timeline {
  const overlap = segments.map((seg, i) => {
    if (i === 0 || seg.transitionIn === 'cut') return 0;
    const wanted = Math.max(1, Math.round(seg.xfadeSec * FPS));
    return Math.min(wanted, Math.floor(Math.min(segments[i - 1].frames, seg.frames) / 3));
  });

  const pieces: TimelinePiece[] = [];
  let totalFrames = 0;
  segments.forEach((seg, i) => {
    const head = overlap[i];
    const tail = i + 1 < segments.length ? overlap[i + 1] : 0;
    if (head > 0) {
      pieces.push({ kind: 'xfade', from: i - 1, to: i, transition: seg.transitionIn as XfadeTransition, frames: head });
      totalFrames += head;
    }
    pieces.push({ kind: 'body', segment: i, startFrame: head, endFrame: seg.frames - tail });
    totalFrames += seg.frames - head - tail;
  });
  return { pieces, overlap, totalFrames };
}

/**
 * Versión "un solo filter_complex" del mismo plan: concat=n=2 para los cortes y
 * xfade=...:offset=<acumulado> para el resto. Produce exactamente los mismos fotogramas que las piezas,
 * pero abre todas las entradas a la vez (medido: ~430 MB con 8 segmentos 720x1280).
 * settb unifica la base de tiempos: concat la cambia a 1/1000000 y xfade exige que coincidan.
 */
export function buildTransitionGraph(segments: TimelineSegment[], timeline = planTimeline(segments)): { graph: string; out: string } {
  const parts = segments.map((_, i) => `[${i}:v]settb=1/30000,setpts=PTS-STARTPTS[s${i}]`);
  let prev = '[s0]';
  let lengthFrames = segments[0]?.frames ?? 0;
  for (let i = 1; i < segments.length; i++) {
    const out = `[m${i}]`;
    const d = timeline.overlap[i];
    if (d === 0) {
      parts.push(`${prev}[s${i}]concat=n=2:v=1:a=0,settb=1/30000${out}`);
      lengthFrames += segments[i].frames;
    } else {
      const offset = (lengthFrames - d) / FPS;
      parts.push(
        `${prev}[s${i}]xfade=transition=${segments[i].transitionIn}:duration=${(d / FPS).toFixed(4)}:offset=${offset.toFixed(4)},settb=1/30000${out}`,
      );
      lengthFrames += segments[i].frames - d;
    }
    prev = out;
  }
  parts.push(`${prev}format=yuv420p[vout]`);
  return { graph: parts.join(';'), out: '[vout]' };
}
