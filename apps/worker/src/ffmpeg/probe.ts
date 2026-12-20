import { type ToolRunner, ToolkitError, runTool } from './run.js';

export interface ProbeResult {
  durationSec: number;
  /** Dimensiones de visualización (ya aplicada la rotación del móvil). */
  width: number;
  height: number;
  rotation: number;
  isVertical: boolean;
  fps: number;
  hasAudio: boolean;
  videoCodec: string;
  /** Transferencia HDR (HLG/PQ) detectada: v2 avisa, el tonemapping queda para Hito 3. */
  hdr: boolean;
}

export function probeArgs(input: string): string[] {
  return [
    '-v',
    'error',
    '-show_entries',
    'format=duration:stream=index,codec_type,codec_name,width,height,r_frame_rate,duration,color_transfer:stream_tags=rotate:stream_side_data=rotation',
    '-of',
    'json',
    input,
  ];
}

interface RawStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  duration?: string;
  color_transfer?: string;
  tags?: { rotate?: string };
  side_data_list?: { rotation?: number | string }[];
}

function parseRate(rate: string | undefined): number {
  if (!rate) return 0;
  const [n, d] = rate.split('/').map(Number);
  return n && d ? n / d : Number(rate) || 0;
}

/** Interpreta ffprobe: rotación por tag `rotate` o side data `rotation` (iOS/Android modernos). */
export function parseProbe(json: string): ProbeResult {
  const data = JSON.parse(json) as { format?: { duration?: string }; streams?: RawStream[] };
  const video = data.streams?.find((s) => s.codec_type === 'video');
  if (!video?.width || !video.height)
    throw new ToolkitError(
      'ffprobe',
      0,
      json.slice(0, 500),
      'El archivo no contiene pista de vídeo',
    );
  const sideRotation = video.side_data_list?.find((s) => s.rotation !== undefined)?.rotation;
  const rotation = Number(video.tags?.rotate ?? sideRotation ?? 0) || 0;
  const swap = Math.abs(rotation) % 180 === 90;
  const width = swap ? video.height : video.width;
  const height = swap ? video.width : video.height;
  const durationSec = Number(data.format?.duration ?? video.duration);
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new ToolkitError(
      'ffprobe',
      0,
      json.slice(0, 500),
      'No se pudo determinar la duración del vídeo',
    );
  }
  return {
    durationSec,
    width,
    height,
    rotation,
    isVertical: height > width,
    fps: parseRate(video.r_frame_rate),
    hasAudio: data.streams?.some((s) => s.codec_type === 'audio') ?? false,
    videoCodec: video.codec_name ?? 'unknown',
    hdr: ['arib-std-b67', 'smpte2084'].includes(video.color_transfer ?? ''),
  };
}

export async function probe(input: string, runner: ToolRunner = runTool): Promise<ProbeResult> {
  const { stdout } = await runner('ffprobe', probeArgs(input), { timeoutMs: 30_000 });
  return parseProbe(stdout);
}
