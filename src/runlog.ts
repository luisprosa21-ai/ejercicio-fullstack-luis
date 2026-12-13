import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

/**
 * Fase 0 (medición): registro por trabajo en runs/<fecha>_<job>/ para tener una línea base y comparar
 * cambios futuros contra ella. Solo observa: nunca cambia el plan, los cortes ni el render, y ningún
 * fallo al escribir puede tumbar un trabajo (cada escritura captura su propio error).
 *
 * Se desactiva con RUN_LOG=off. RUNS_DIR cambia la carpeta. RUN_LOG_VIDEO=1 guarda también el reel.
 * Nunca se guardan API keys: solo nombres de variables de configuración y valores no secretos.
 */

const run = promisify(execFile);
const PROJECT_ROOT = path.resolve(__dirname, '..');

export function runLogEnabled(): boolean {
  return (process.env.RUN_LOG ?? '').trim().toLowerCase() !== 'off';
}

export function runsDir(): string {
  return path.resolve(PROJECT_ROOT, process.env.RUNS_DIR?.trim() || 'runs');
}

/** Variables de configuración que influyen en el resultado (ninguna es secreta; APP_API_KEY nunca se registra). */
const CONFIG_KEYS = [
  'AI_PROVIDER',
  'GEMINI_MODEL',
  'GEMINI_VIDEO_FPS',
  'GEMINI_THINKING_LEVEL',
  'GEMINI_PROMPT_VERSION',
  'RENDER_TIMEOUT_MS',
  'RENDER_ENGINE',
  'REMOTION_CONCURRENCY',
  'DEMO_MODE',
] as const;

function stamp(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

/** Metadatos del bruto que importan para la precisión de los cortes (fps reales, VFR, inicio, rotación, audio). */
export interface MediaProbe {
  size_bytes: number | null;
  duration: number | null;
  start_time: number | null;
  bit_rate: number | null;
  video: {
    codec: string | null;
    width: number | null;
    height: number | null;
    pix_fmt: string | null;
    r_frame_rate: string | null;
    avg_frame_rate: string | null;
    /** true si la frecuencia nominal y la media no coinciden (típico de móviles: frecuencia variable). */
    vfr: boolean | null;
    nb_frames: number | null;
    rotation: number | null;
    color: { range: string | null; space: string | null; transfer: string | null; primaries: string | null };
  } | null;
  audio: { codec: string | null; sample_rate: number | null; channels: number | null } | null;
}

const num = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function rate(value: string | undefined): number | null {
  if (!value || !value.includes('/')) return num(value);
  const [a, b] = value.split('/').map(Number);
  return b ? a / b : null;
}

export async function probeMedia(file: string, countFrames = false): Promise<MediaProbe | null> {
  try {
    const args = ['-v', 'error', '-show_format', '-show_streams', '-of', 'json'];
    if (countFrames) args.unshift('-count_packets');
    const { stdout } = await run('ffprobe', [...args, file], { maxBuffer: 8 * 1024 * 1024 });
    const data = JSON.parse(stdout) as {
      format?: Record<string, string>;
      streams?: Array<Record<string, any>>;
    };
    const v = data.streams?.find((s) => s.codec_type === 'video');
    const a = data.streams?.find((s) => s.codec_type === 'audio');
    const rotation =
      num(v?.tags?.rotate) ?? num(v?.side_data_list?.find((d: Record<string, unknown>) => d.rotation !== undefined)?.rotation) ?? null;
    const r = rate(v?.r_frame_rate);
    const avg = rate(v?.avg_frame_rate);
    return {
      size_bytes: num(data.format?.size),
      duration: num(data.format?.duration),
      start_time: num(data.format?.start_time),
      bit_rate: num(data.format?.bit_rate),
      video: v
        ? {
            codec: v.codec_name ?? null,
            width: num(v.width),
            height: num(v.height),
            pix_fmt: v.pix_fmt ?? null,
            r_frame_rate: v.r_frame_rate ?? null,
            avg_frame_rate: v.avg_frame_rate ?? null,
            vfr: r !== null && avg !== null ? Math.abs(r - avg) > 0.01 : null,
            nb_frames: num(v.nb_read_packets ?? v.nb_frames),
            rotation,
            color: {
              range: v.color_range ?? null,
              space: v.color_space ?? null,
              transfer: v.color_transfer ?? null,
              primaries: v.color_primaries ?? null,
            },
          }
        : null,
      audio: a ? { codec: a.codec_name ?? null, sample_rate: num(a.sample_rate), channels: num(a.channels) } : null,
    };
  } catch {
    return null;
  }
}

async function gitCommit(): Promise<string | null> {
  try {
    const { stdout } = await run('git', ['rev-parse', '--short', 'HEAD'], { cwd: PROJECT_ROOT });
    const { stdout: dirty } = await run('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: PROJECT_ROOT });
    return `${stdout.trim()}${dirty.trim() ? '+cambios' : ''}`;
  } catch {
    return null;
  }
}

/**
 * Capturas del reel final cada segundo (en el centro de cada segundo) a 360 px de ancho, más una hoja de
 * contactos. Independiente del motor: compara el aspecto final entre ejecuciones.
 */
async function extractStills(video: string, outDir: string, duration: number): Promise<string[]> {
  await fs.mkdir(outDir, { recursive: true });
  const files: string[] = [];
  for (let t = 0.5; t < duration; t += 1) {
    const out = path.join(outDir, `t${String(Math.floor(t)).padStart(3, '0')}.jpg`);
    try {
      await run('ffmpeg', ['-v', 'error', '-y', '-ss', t.toFixed(2), '-i', video, '-frames:v', '1', '-vf', 'scale=360:-2', '-q:v', '4', out]);
      files.push(out);
    } catch {
      // un fotograma ilegible no invalida el registro
    }
  }
  if (files.length) {
    const cols = 6;
    const rows = Math.ceil(files.length / cols);
    try {
      await run('ffmpeg', [
        '-v', 'error', '-y', '-framerate', '1', '-pattern_type', 'glob', '-i', path.join(outDir, 't*.jpg'),
        '-vf', `scale=180:-2,tile=${cols}x${rows}:padding=4:color=white`, '-frames:v', '1', '-q:v', '4',
        path.join(path.dirname(outDir), 'contact.jpg'),
      ]);
    } catch {
      // la hoja de contactos es una ayuda visual, no imprescindible
    }
  }
  return files;
}

export class RunRecorder {
  readonly dir: string | null;
  readonly id: string;
  private readonly started = Date.now();
  private readonly marks: Array<{ phase: string; at_ms: number }> = [];
  private readonly timings: Record<string, number> = {};
  private readonly data: Record<string, unknown> = {};
  private warned = false;

  constructor(jobId: string) {
    this.id = `${stamp()}_${jobId.slice(0, 8)}`;
    this.dir = runLogEnabled() ? path.join(runsDir(), this.id) : null;
  }

  /**
   * Registro nuevo para un render repetido desde el editor: hereda los datos del análisis (petición a la
   * IA, entrada...) y copia sus planos, pero mide solo el nuevo render. parent_run enlaza con el original.
   */
  async fork(jobId: string): Promise<RunRecorder> {
    const child = new RunRecorder(jobId);
    Object.assign(child.data, this.data, { parent_run: this.id });
    delete child.data.output;
    delete child.data.audit;
    delete child.data.loudness;
    if (this.dir && child.dir) {
      await child.safe(async () => {
        await fs.mkdir(child.dir!, { recursive: true });
        for (const name of ['plan.raw.json', 'plan.json', 'plan.review.json']) {
          await fs.copyFile(path.join(this.dir!, name), path.join(child.dir!, name)).catch(() => undefined);
        }
      });
    }
    return child;
  }

  /** Marca el inicio de una fase; su duración se calcula al llegar la siguiente marca o al cerrar. */
  mark(phase: string): void {
    this.marks.push({ phase, at_ms: Date.now() - this.started });
  }

  /** Tiempos medidos dentro de un servicio (p. ej. subida, procesado y análisis de Gemini). */
  addTimings(prefix: string, values: Record<string, number> | undefined): void {
    for (const [k, v] of Object.entries(values ?? {})) this.timings[`${prefix}.${k}`] = Math.round(v);
  }

  set(key: string, value: unknown): void {
    this.data[key] = value;
  }

  async writeJson(name: string, value: unknown): Promise<void> {
    if (!this.dir) return;
    await this.safe(async () => {
      await fs.mkdir(this.dir!, { recursive: true });
      await fs.writeFile(path.join(this.dir!, name), `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    });
  }

  async writeText(name: string, value: string): Promise<void> {
    if (!this.dir) return;
    await this.safe(async () => {
      await fs.mkdir(this.dir!, { recursive: true });
      await fs.writeFile(path.join(this.dir!, name), value, 'utf8');
    });
  }

  /** Métricas del MP4 final, capturas y (opcional) copia del reel. */
  async recordOutput(outputPath: string, expectedDuration: number | null): Promise<void> {
    if (!this.dir) return;
    await this.safe(async () => {
      const probe = await probeMedia(outputPath, true);
      const fps = rate(probe?.video?.avg_frame_rate ?? undefined);
      this.data.output = {
        probe,
        expected_duration: expectedDuration,
        duration_delta: probe?.duration != null && expectedDuration != null ? Math.round((probe.duration - expectedDuration) * 1000) / 1000 : null,
        expected_frames: expectedDuration != null && fps ? Math.round(expectedDuration * fps) : null,
      };
      if (probe?.duration) await extractStills(outputPath, path.join(this.dir!, 'stills'), probe.duration);
      if (['1', 'true', 'on'].includes((process.env.RUN_LOG_VIDEO ?? '').trim().toLowerCase())) {
        await fs.copyFile(outputPath, path.join(this.dir!, 'reel.mp4'));
      }
    });
  }

  /** run.json: resumen comparable entre ejecuciones. Se llama al terminar, con éxito o con error. */
  async finish(status: 'done' | 'error' | 'review', extra: Record<string, unknown> = {}): Promise<void> {
    if (!this.dir) return;
    // 'review' es un registro provisional (análisis listo, esperando al editor): no cierra las fases.
    const marks = [...this.marks, { phase: 'end', at_ms: Date.now() - this.started }];
    const phases: Record<string, number> = {};
    for (let i = 0; i < marks.length - 1; i++) {
      phases[marks[i].phase] = (phases[marks[i].phase] ?? 0) + marks[i + 1].at_ms - marks[i].at_ms;
    }
    const config = Object.fromEntries(CONFIG_KEYS.map((k) => [k, process.env[k]?.trim() || null]));
    await this.writeJson('run.json', {
      id: this.id,
      status,
      created_at: new Date(this.started).toISOString(),
      total_ms: Date.now() - this.started,
      commit: await gitCommit(),
      node: process.version,
      config,
      timings: { phases_ms: phases, detail_ms: this.timings },
      ...this.data,
      ...extra,
    });
  }

  private async safe(fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      if (!this.warned) console.warn(`[runlog] no se pudo escribir el registro ${this.id}: ${(err as Error).message}`);
      this.warned = true;
    }
  }
}

/** Para los scripts de comparación: ¿existe la carpeta de registro? */
export function runPath(id: string): string | null {
  const candidate = path.isAbsolute(id) ? id : path.join(runsDir(), id);
  return existsSync(candidate) ? candidate : null;
}
