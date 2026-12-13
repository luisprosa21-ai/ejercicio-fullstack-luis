import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * Proxy ligero del vídeo bruto SOLO para el visor del editor (@remotion/player): lado corto a 540 px,
 * H.264 ultrafast/CRF 28, un fotograma clave cada 15 (medio segundo a 30 fps) y sin audio (el reel no
 * usa el audio original). Con keyframes tan juntos el navegador salta a cualquier plano al instante.
 * El render final nunca lo usa: sigue trabajando con el bruto original.
 */
export const PROXY_SHORT_SIDE = 540;

export interface ProxyResult {
  ok: boolean;
  ms: number;
  bytes: number | null;
  reason?: string;
}

export async function makePreviewProxy(input: string, output: string, timeoutMs = 180_000): Promise<ProxyResult> {
  const started = Date.now();
  const tmp = `${output}.part.mp4`;
  const s = PROXY_SHORT_SIDE;
  try {
    await run(
      'ffmpeg',
      [
        '-hide_banner', '-nostdin', '-y', '-loglevel', 'error',
        '-i', input,
        // Lado corto a 540 px (sin ampliar nunca), respetando la orientación (rotación ya aplicada por FFmpeg).
        '-vf', `scale='if(gt(iw,ih),-2,min(${s},iw))':'if(gt(iw,ih),min(${s},ih),-2)'`,
        '-map', '0:v:0',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28',
        '-g', '15', '-keyint_min', '15', '-sc_threshold', '0',
        '-pix_fmt', 'yuv420p',
        '-an',
        '-movflags', '+faststart',
        tmp,
      ],
      { timeout: timeoutMs, windowsHide: true },
    );
    await fs.rename(tmp, output);
    const { size } = await fs.stat(output);
    return { ok: true, ms: Date.now() - started, bytes: size };
  } catch (err) {
    await fs.rm(tmp, { force: true });
    return { ok: false, ms: Date.now() - started, bytes: null, reason: (err as Error).message.slice(0, 200) };
  }
}
