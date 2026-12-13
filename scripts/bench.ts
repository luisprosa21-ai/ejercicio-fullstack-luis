/**
 * Conjunto de referencia (fase 0): lanza cada bruto de bench/cases.json contra el servidor en marcha,
 * espera a que termine y anota qué registro de runs/ generó. Con --golden guarda esas ejecuciones como
 * referencia en bench/golden/<caso>/ para compararlas después con `npm run compare`.
 *
 *   npm run bench                         # todos los casos, una vez
 *   npm run bench -- --repeat 3           # 3 veces cada caso: mide la variación natural del modelo
 *   npm run bench -- --only atico --golden
 *   npm run bench -- --url http://localhost:3000 --label antes-fase1
 *
 * El análisis lo decide la configuración del servidor (AI_PROVIDER, GEMINI_THINKING_LEVEL...). Si el
 * servidor usa OpenAI, la key se lee de OPENAI_API_KEY en el entorno del script y solo viaja en la
 * petición: nunca se escribe. Si el servidor exige clave de acceso, se lee de APP_API_KEY (o de .env).
 */
import { cpSync, existsSync, mkdirSync, openAsBlob, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

interface BenchCase {
  name: string;
  /** Ruta al bruto (absoluta o relativa a la raíz del proyecto). */
  video: string;
  /** Nota del inmueble, tal cual la escribiría el comercial. */
  note: string;
  /** Estilo forzado (warm_minimal, urban_dynamic, editorial_luxury, bold_showcase) o null/"auto". */
  style?: string | null;
  /** true para lanzar el caso en modo demo (sin IA). */
  demo?: boolean;
}

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = (name: string, fallback?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const flag = (name: string) => args.includes(`--${name}`);

const url = (opt('url', process.env.BENCH_URL ?? 'http://localhost:3000') as string).replace(/\/$/, '');
const casesFile = path.resolve(ROOT, opt('cases', 'bench/cases.json') as string);
const repeat = Math.max(1, Number(opt('repeat', '1')) || 1);
const only = opt('only');
const label = opt('label', 'run') as string;
const golden = flag('golden');
const runsDir = path.resolve(ROOT, process.env.RUNS_DIR?.trim() || 'runs');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Clave de acceso del servidor: entorno del script o, si no, la línea APP_API_KEY del .env del proyecto. */
function accessKey(): string {
  if (process.env.APP_API_KEY?.trim()) return process.env.APP_API_KEY.trim();
  try {
    const line = readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/).find((l) => /^\s*APP_API_KEY\s*=/.test(l));
    return line ? line.split('=').slice(1).join('=').trim().replace(/^["']|["']$/g, '') : '';
  } catch {
    return '';
  }
}
const stamp = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

/** El servidor entrega el reel antes de escribir capturas y run.json: se espera a que el registro esté completo. */
async function waitForRecord(runId: string, timeoutMs = 180_000): Promise<boolean> {
  const file = path.join(runsDir, runId, 'run.json');
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (existsSync(file)) return true;
    await sleep(1000);
  }
  return false;
}

async function runCase(c: BenchCase, provider: string): Promise<Record<string, unknown>> {
  const video = path.resolve(ROOT, c.video);
  if (!existsSync(video)) return { case: c.name, status: 'skipped', error: `No existe el vídeo ${video}` };

  const form = new FormData();
  form.append('propertyInfo', c.note);
  form.append('visualStyle', c.style || 'auto');
  if (c.demo) form.append('demo', 'true');
  else if (provider !== 'gemini') {
    const key = process.env.OPENAI_API_KEY?.trim();
    if (!key) return { case: c.name, status: 'skipped', error: 'El servidor usa OpenAI y falta OPENAI_API_KEY en el entorno del script.' };
    form.append('apiKey', key);
  }
  form.append('video', await openAsBlob(video), path.basename(video));

  const started = Date.now();
  const key = accessKey();
  const res = await fetch(`${url}/api/process`, { method: 'POST', body: form, headers: key ? { 'X-API-Key': key } : {} });
  const body = (await res.json()) as { jobId?: string; error?: { message: string } };
  if (!res.ok || !body.jobId) return { case: c.name, status: 'error', error: body.error?.message ?? `HTTP ${res.status}` };

  let last: Record<string, any> = {};
  let lastStep = '';
  while (Date.now() - started < 30 * 60 * 1000) {
    await sleep(2000);
    last = (await (await fetch(`${url}/api/status/${body.jobId}`)).json()) as Record<string, any>;
    if (last.step !== lastStep) {
      lastStep = last.step;
      process.stdout.write(`   ${String(last.progress).padStart(3)} % ${lastStep}\n`);
    }
    if (last.status === 'done' || last.status === 'error') break;
  }
  const s = last.summary ?? {};
  return {
    case: c.name,
    status: last.status ?? 'timeout',
    run_id: last.run_id ?? s.run_id ?? null,
    error: last.error?.message ?? null,
    wall_ms: Date.now() - started,
    duration: s.duration ?? null,
    clips: Array.isArray(s.clips) ? s.clips.length : null,
    engine: s.art?.engine ?? null,
    thinking_level: s.ai?.thinking_level ?? null,
    warnings: Array.isArray(s.warnings) ? s.warnings.length : null,
    tokens: s.usage ? { input: s.usage.input_tokens, output: s.usage.output_tokens, reasoning: s.usage.reasoning_tokens, total: s.usage.total_tokens } : null,
  };
}

async function main(): Promise<void> {
  if (!existsSync(casesFile)) {
    console.error(`No existe ${path.relative(ROOT, casesFile)}. Copia bench/cases.example.json a bench/cases.json y pon tus brutos.`);
    process.exit(1);
  }
  const cases = (JSON.parse(readFileSync(casesFile, 'utf8')) as BenchCase[]).filter((c) => !only || c.name.includes(only));
  if (!cases.length) {
    console.error('No hay casos que ejecutar.');
    process.exit(1);
  }

  let config: { aiProvider?: string; aiModel?: string; engine?: string };
  try {
    config = (await (await fetch(`${url}/api/config`)).json()) as typeof config;
  } catch {
    console.error(`No responde el servidor en ${url}. Arráncalo antes con npm run dev.`);
    process.exit(1);
  }
  console.log(`Servidor ${url} · IA ${config.aiProvider} (${config.aiModel}) · motor ${config.engine} · ${cases.length} casos × ${repeat}`);

  const results: Array<Record<string, unknown>> = [];
  for (const c of cases) {
    for (let attempt = 1; attempt <= repeat; attempt++) {
      console.log(`\n▶ ${c.name}${repeat > 1 ? ` (${attempt}/${repeat})` : ''}`);
      const r: Record<string, any> = { ...(await runCase(c, config.aiProvider ?? 'openai')), attempt };
      if (r.run_id && !(await waitForRecord(String(r.run_id)))) {
        r.record_warning = `runs/${r.run_id}/run.json no apareció (¿el servidor corre en otra máquina o con RUNS_DIR distinto?)`;
        console.warn(`   ⚠ ${r.record_warning}`);
      }
      results.push(r);
      console.log(`   → ${r.status}${r.run_id ? ` · runs/${r.run_id}` : ''}${r.error ? ` · ${r.error}` : ''}`);

      if (golden && attempt === 1 && r.status === 'done' && r.run_id) {
        const target = path.join(ROOT, 'bench', 'golden', c.name);
        rmSync(target, { recursive: true, force: true });
        mkdirSync(path.dirname(target), { recursive: true });
        cpSync(path.join(runsDir, String(r.run_id)), target, { recursive: true });
        console.log(`   ★ guardado como referencia en bench/golden/${c.name}`);
      }
    }
  }

  const outDir = path.join(ROOT, 'bench', 'results');
  mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `${stamp()}_${label}.json`);
  writeFileSync(out, `${JSON.stringify({ url, config, repeat, results }, null, 2)}\n`);
  console.log(`\nResultados: ${path.relative(ROOT, out)}`);
  console.table(
    results.map((r: any) => ({
      caso: r.case,
      intento: r.attempt,
      estado: r.status,
      clips: r.clips,
      'duración (s)': r.duration,
      razonamiento: r.thinking_level,
      tokens: r.tokens?.total ?? null,
      avisos: r.warnings,
      'tiempo (s)': r.wall_ms ? Math.round(r.wall_ms / 1000) : null,
      registro: r.run_id,
    })),
  );
}

void main();
