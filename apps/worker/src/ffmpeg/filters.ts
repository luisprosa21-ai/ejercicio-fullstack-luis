import type { GradeSpec } from '@reels/core';
import { FPS, HEIGHT, WIDTH } from '@reels/core';

/** Parámetros uniformes de codificación H.264 (preservados de v1). */
export const ENCODE_ARGS = [
  '-r',
  String(FPS),
  '-pix_fmt',
  'yuv420p',
  '-c:v',
  'libx264',
  '-profile:v',
  'high',
  '-preset',
  'veryfast',
  '-color_primaries',
  'bt709',
  '-color_trc',
  'bt709',
  '-colorspace',
  'bt709',
  '-video_track_timescale',
  '30000',
] as const;

/** Etalonaje por estilo: `eq` + `unsharp` suave. */
export function gradeFilter(g: GradeSpec): string {
  return `eq=contrast=${g.contrast}:brightness=${g.brightness}:saturation=${g.saturation},unsharp=5:5:0.4:5:5:0.0`;
}

/**
 * Reencuadre a 9:16. Vertical: cover + crop. Horizontal: fondo desenfocado de bajo
 * consumo (blur a 180×320 y reescalado) con el plano completo centrado encima.
 */
export function reframeFilter(isVertical: boolean, w = WIDTH, h = HEIGHT): string {
  if (isVertical) {
    return `[0:v]fps=${FPS},scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1[base]`;
  }
  return [
    `[0:v]fps=${FPS},split[bgsrc][fgsrc]`,
    `[bgsrc]scale=180:320:force_original_aspect_ratio=increase,crop=180:320,boxblur=10:2,scale=${w}:${h},setsar=1[bg]`,
    `[fgsrc]scale=${w}:-2,setsar=1[fg]`,
    `[bg][fg]overlay=(W-w)/2:(H-h)/2[base]`,
  ].join(';');
}

/** Relleno de seguridad al final del bruto (desfase audio/vídeo en ffprobe). */
export const END_PAD = 'tpad=stop_mode=clone:stop_duration=2';

export interface PreprocessClipInput {
  input: string;
  output: string;
  startSec: number;
  durationSec: number;
  isVertical: boolean;
  grade: GradeSpec;
}

export function clipFrames(durationSec: number): number {
  return Math.max(1, Math.round(durationSec * FPS));
}

/** Recorta un clip a 1080×1920 @ 30 fps, etalonado, sin audio y con nº de frames exacto. */
export function preprocessClipArgs(c: PreprocessClipInput): string[] {
  const graph = `${reframeFilter(c.isVertical)};[base]${gradeFilter(c.grade)},${END_PAD}[v]`;
  return [
    '-y',
    '-v',
    'error',
    '-ss',
    c.startSec.toFixed(3),
    '-i',
    c.input,
    '-t',
    (c.durationSec + 0.2).toFixed(3),
    '-filter_complex',
    graph,
    '-map',
    '[v]',
    '-frames:v',
    String(clipFrames(c.durationSec)),
    '-an',
    ...ENCODE_ARGS,
    '-crf',
    '18',
    '-movflags',
    '+faststart',
    c.output,
  ];
}

/** Foto etalonada a cover 1.1× de 1080×1920 (margen para Ken Burns sin perder nitidez). */
export function preparePhotoArgs(input: string, output: string, grade: GradeSpec): string[] {
  const w = Math.round(WIDTH * 1.1);
  const h = Math.round(HEIGHT * 1.1);
  return [
    '-y',
    '-v',
    'error',
    '-i',
    input,
    '-vf',
    `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,${gradeFilter(grade)}`,
    '-frames:v',
    '1',
    '-q:v',
    '3',
    output,
  ];
}

/** Miniatura para análisis multimodal (lado largo 1024 px, JPEG). */
export function analysisPhotoArgs(input: string, output: string): string[] {
  return [
    '-y',
    '-v',
    'error',
    '-i',
    input,
    '-vf',
    "scale='if(gt(iw,ih),min(1024,iw),-2)':'if(gt(iw,ih),-2,min(1024,ih))'",
    '-frames:v',
    '1',
    '-q:v',
    '4',
    output,
  ];
}

/** Fotograma para el fondo de la end card (540 px; Remotion lo desenfoca). */
export function endCardFrameArgs(input: string, atSec: number, output: string): string[] {
  return [
    '-y',
    '-v',
    'error',
    '-ss',
    atSec.toFixed(3),
    '-i',
    input,
    '-frames:v',
    '1',
    '-vf',
    'scale=540:-2',
    '-q:v',
    '4',
    output,
  ];
}

/** Proxy ligero 540p con keyframe cada 0,5 s para scrubbing (editor del Hito 3). */
export function proxyArgs(input: string, output: string): string[] {
  return [
    '-y',
    '-v',
    'error',
    '-i',
    input,
    '-vf',
    "scale='if(gt(iw,ih),-2,min(540,iw))':'if(gt(iw,ih),min(540,ih),-2)'",
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '28',
    '-g',
    '15',
    '-keyint_min',
    '15',
    '-sc_threshold',
    '0',
    '-pix_fmt',
    'yuv420p',
    '-an',
    '-movflags',
    '+faststart',
    output,
  ];
}

/** Remux con faststart cuando no hay audio que normalizar. */
export function faststartArgs(input: string, output: string): string[] {
  return ['-y', '-v', 'error', '-i', input, '-c', 'copy', '-movflags', '+faststart', output];
}
