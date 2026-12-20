import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import type { ReelProps } from '@reels/core';
import { COMPOSITION_ID, REMOTION_ENTRY, webpackExtensionAlias } from '@reels/remotion';

export interface RenderOptions {
  props: ReelProps;
  output: string;
  onProgress?: (progress: number) => void;
  signal?: AbortSignal;
}

/** Puerto de render: el pipeline no conoce Remotion directamente. */
export interface ReelRenderer {
  render(opts: RenderOptions): Promise<void>;
}

export interface RemotionRendererOptions {
  browserExecutable?: string | null | undefined;
  concurrency?: number;
  timeoutMs?: number;
}

export class RenderError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'RenderError';
  }
}

/**
 * Renderer Remotion: el bundle se compila una vez por proceso y se reutiliza.
 * Ajustes de memoria y color preservados de v1 (bt709, yuv420p, caché offthread acotada).
 */
export function createRemotionRenderer(opts: RemotionRendererOptions = {}): ReelRenderer {
  let serveUrl: Promise<string> | null = null;
  const getBundle = () =>
    (serveUrl ??= bundle({
      entryPoint: REMOTION_ENTRY,
      webpackOverride: (c) => webpackExtensionAlias(c),
    }));

  return {
    async render({ props, output, onProgress, signal }) {
      const url = await getBundle();
      const inputProps = props as unknown as Record<string, unknown>;
      const common = {
        serveUrl: url,
        inputProps,
        browserExecutable: opts.browserExecutable ?? null,
      };
      try {
        const composition = await selectComposition({ ...common, id: COMPOSITION_ID });
        // Deadline global del render (además del timeout por delayRender de cada frame).
        const deadline = AbortSignal.timeout(opts.timeoutMs ?? 600_000);
        const cancel = cancelSignal(signal ? AbortSignal.any([signal, deadline]) : deadline);
        await renderMedia({
          ...common,
          composition,
          codec: 'h264',
          outputLocation: output,
          pixelFormat: 'yuv420p',
          colorSpace: 'bt709',
          crf: 20,
          x264Preset: 'veryfast',
          audioCodec: 'aac',
          concurrency: opts.concurrency ?? 1,
          disallowParallelEncoding: true,
          offthreadVideoCacheSizeInBytes: 64 * 1024 * 1024,
          offthreadVideoThreads: 1,
          timeoutInMilliseconds: 60_000,
          cancelSignal: cancel,
          onProgress: ({ progress }) => onProgress?.(progress),
        });
      } catch (err) {
        throw new RenderError(`Remotion no pudo renderizar el reel: ${(err as Error).message}`, {
          cause: err,
        });
      }
    },
  };
}

function cancelSignal(signal: AbortSignal) {
  return (callback: () => void) => {
    if (signal.aborted) callback();
    else signal.addEventListener('abort', callback, { once: true });
  };
}
