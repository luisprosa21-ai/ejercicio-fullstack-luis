import { spawn } from 'node:child_process';

export type ToolBinary = 'ffmpeg' | 'ffprobe';

export class ToolkitError extends Error {
  constructor(
    readonly tool: ToolBinary,
    readonly exitCode: number | null,
    readonly stderrTail: string,
    message: string,
  ) {
    super(message);
    this.name = 'ToolkitError';
  }
}

export interface ToolResult {
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** Ejecutor inyectable (los tests pueden sustituirlo). */
export type ToolRunner = (
  bin: ToolBinary,
  args: readonly string[],
  opts?: RunOptions,
) => Promise<ToolResult>;

const TAIL = 2000;

/** Ejecuta ffmpeg/ffprobe sin shell; los errores conservan el final de stderr (nunca se colapsan). */
export const runTool: ToolRunner = (bin, args, opts = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], signal: opts.signal });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => {
      stderr += d;
      if (stderr.length > 1_000_000) stderr = stderr.slice(-500_000);
    });
    const timer = opts.timeoutMs
      ? setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs).unref()
      : undefined;
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(
        new ToolkitError(
          bin,
          null,
          stderr.slice(-TAIL),
          `${bin} no se pudo ejecutar: ${err.message}`,
        ),
      );
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else {
        const why = signal ? `señal ${signal}` : `código ${code}`;
        const tail = stderr.trim().split('\n').slice(-3).join(' | ');
        reject(new ToolkitError(bin, code, stderr.slice(-TAIL), `${bin} falló (${why}): ${tail}`));
      }
    });
  });

export async function toolsAvailable(runner: ToolRunner = runTool): Promise<boolean> {
  try {
    await runner('ffmpeg', ['-version'], { timeoutMs: 5000 });
    await runner('ffprobe', ['-version'], { timeoutMs: 5000 });
    return true;
  } catch {
    return false;
  }
}
