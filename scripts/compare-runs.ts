/**
 * Compara dos ejecuciones registradas (fase 0) y escribe un informe en Markdown: coste en tokens, tiempos,
 * cortes clip a clip, salida (duración y fotogramas) y parecido visual de las capturas (SSIM de FFmpeg).
 *
 *   npm run compare -- <A> <B>                 # ids de runs/, rutas o bench/golden/<caso>
 *   npm run compare -- --golden atico <B>      # referencia del caso frente a una ejecución
 *   npm run compare -- --golden atico latest   # frente a la ejecución más reciente de runs/
 *   npm run compare -- <A> <B> --out informe.md
 *
 * Las ejecuciones con IA no son deterministas: compara primero dos ejecuciones del mismo código
 * (npm run bench -- --repeat 2) para saber cuánta variación es normal antes de juzgar un cambio.
 */
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOT = path.resolve(__dirname, '..');
const RUNS = path.resolve(ROOT, process.env.RUNS_DIR?.trim() || 'runs');

const argv = process.argv.slice(2);
const outIndex = argv.indexOf('--out');
const outFile = outIndex >= 0 ? argv[outIndex + 1] : null;
const goldenIndex = argv.indexOf('--golden');
const flagValues = new Set([outIndex, goldenIndex].filter((i) => i >= 0).map((i) => i + 1));
const positional = argv.filter((a, i) => !a.startsWith('--') && !flagValues.has(i));

function latestRun(): string | null {
  if (!existsSync(RUNS)) return null;
  const dirs = readdirSync(RUNS).filter((d) => existsSync(path.join(RUNS, d, 'run.json'))).sort();
  return dirs.length ? path.join(RUNS, dirs[dirs.length - 1]) : null;
}

function resolveRun(ref: string): string {
  if (ref === 'latest') {
    const l = latestRun();
    if (!l) throw new Error('No hay ejecuciones en runs/.');
    return l;
  }
  for (const candidate of [ref, path.join(RUNS, ref), path.join(ROOT, ref), path.join(ROOT, 'bench', 'golden', ref)]) {
    if (existsSync(path.join(candidate, 'run.json'))) return path.resolve(candidate);
  }
  throw new Error(`No encuentro la ejecución "${ref}" (busco run.json en runs/, en la ruta dada y en bench/golden/).`);
}

const readJson = (dir: string, file: string): any => {
  const f = path.join(dir, file);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
};

const fmt = (n: unknown, digits = 0) => (typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('es-ES', { maximumFractionDigits: digits }) : '—');
function delta(a: unknown, b: unknown, digits = 0): string {
  if (typeof a !== 'number' || typeof b !== 'number') return '—';
  const d = b - a;
  const pct = a ? ` (${d >= 0 ? '+' : ''}${((d / a) * 100).toFixed(1)} %)` : '';
  return `${d >= 0 ? '+' : ''}${fmt(d, digits)}${pct}`;
}
const row = (cells: unknown[]) => `| ${cells.map((c) => String(c ?? '—').replace(/\|/g, '\\|')).join(' | ')} |`;

async function ssim(a: string, b: string): Promise<number | null> {
  try {
    const { stderr } = await run('ffmpeg', ['-v', 'info', '-i', a, '-i', b, '-lavfi', '[0:v][1:v]scale2ref[x][y];[x][y]ssim', '-f', 'null', '-'], {
      maxBuffer: 4 * 1024 * 1024,
    });
    const m = stderr.match(/All:([0-9.]+)/);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  let refA: string | undefined;
  let refB: string | undefined;
  if (goldenIndex >= 0) {
    refA = path.join(ROOT, 'bench', 'golden', argv[goldenIndex + 1]);
    refB = positional[0] ?? 'latest';
  } else {
    [refA, refB] = positional;
  }
  if (!refA || !refB) {
    console.error('Uso: npm run compare -- <A> <B>   ó   npm run compare -- --golden <caso> [B|latest]');
    process.exit(1);
  }
  const A = resolveRun(refA);
  const B = resolveRun(refB);
  const ra = readJson(A, 'run.json');
  const rb = readJson(B, 'run.json');
  const renderA = readJson(A, 'render.json');
  const renderB = readJson(B, 'render.json');
  const lines: string[] = [];
  const out = (s = '') => lines.push(s);

  out(`# Comparación de ejecuciones`);
  out();
  out(row(['', 'A', 'B']));
  out(row(['---', '---', '---']));
  out(row(['Registro', path.relative(ROOT, A), path.relative(ROOT, B)]));
  out(row(['Estado', ra.status, rb.status]));
  out(row(['Commit', ra.commit, rb.commit]));
  out(row(['IA', `${ra.ai?.provider ?? '—'} ${ra.ai?.model ?? ''}`, `${rb.ai?.provider ?? '—'} ${rb.ai?.model ?? ''}`]));
  out(row(['Motor', ra.engine, rb.engine]));
  out(row(['Razonamiento', ra.ai_request?.thinking_level ?? '—', rb.ai_request?.thinking_level ?? '—']));
  for (const k of Object.keys({ ...ra.config, ...rb.config })) if (ra.config?.[k] !== rb.config?.[k]) out(row([k, ra.config?.[k], rb.config?.[k]]));
  const sameSource =
    ra.source?.probe?.size_bytes === rb.source?.probe?.size_bytes && ra.source?.probe?.duration === rb.source?.probe?.duration;
  out();
  if (!sameSource) out(`> ⚠ Los brutos no coinciden (tamaño o duración distintos): la comparación de cortes no es válida.`);
  if (ra.input?.note !== rb.input?.note) out(`> ⚠ La nota del inmueble es distinta en A y B.`);

  // Coste
  out(`\n## Coste en tokens\n`);
  out(row(['', 'A', 'B', 'Δ']));
  out(row(['---', '---:', '---:', '---:']));
  for (const [label, key] of [['Entrada', 'input_tokens'], ['Salida', 'output_tokens'], ['Razonamiento', 'reasoning_tokens'], ['Total', 'total_tokens']] as const) {
    out(row([label, fmt(ra.usage?.[key]), fmt(rb.usage?.[key]), delta(ra.usage?.[key], rb.usage?.[key])]));
  }
  out(row(['En caché', fmt(ra.usage?.details?.cached_tokens), fmt(rb.usage?.details?.cached_tokens), delta(ra.usage?.details?.cached_tokens, rb.usage?.details?.cached_tokens)]));
  const mods = new Set([...Object.keys(ra.usage?.details?.input_by_modality ?? {}), ...Object.keys(rb.usage?.details?.input_by_modality ?? {})]);
  for (const m of mods) {
    const a = ra.usage?.details?.input_by_modality?.[m];
    const b = rb.usage?.details?.input_by_modality?.[m];
    out(row([`Entrada ${m.toLowerCase()}`, fmt(a), fmt(b), delta(a, b)]));
  }

  // Tiempos
  out(`\n## Tiempos (ms)\n`);
  out(row(['Fase', 'A', 'B', 'Δ']));
  out(row(['---', '---:', '---:', '---:']));
  out(row(['Total', fmt(ra.total_ms), fmt(rb.total_ms), delta(ra.total_ms, rb.total_ms)]));
  for (const group of ['phases_ms', 'detail_ms']) {
    const keys = new Set([...Object.keys(ra.timings?.[group] ?? {}), ...Object.keys(rb.timings?.[group] ?? {})]);
    for (const k of keys) out(row([k, fmt(ra.timings?.[group]?.[k]), fmt(rb.timings?.[group]?.[k]), delta(ra.timings?.[group]?.[k], rb.timings?.[group]?.[k])]));
  }

  // Cortes
  const ca: any[] = renderA?.clips ?? [];
  const cb: any[] = renderB?.clips ?? [];
  out(`\n## Cortes (clips renderizados)\n`);
  out(`A: ${ca.length} clips · ${fmt(renderA?.duration, 2)} s — B: ${cb.length} clips · ${fmt(renderB?.duration, 2)} s\n`);
  out(row(['A ↔ B', 'A inicio–fin', 'B inicio–fin', 'Δ inicio', 'Δ fin', 'Estancia A / B', 'Layout A / B', 'Título A / B']));
  out(row(['---:', '---', '---', '---:', '---:', '---', '---', '---']));
  // Emparejamiento por plano (máximo solape en el vídeo original), no por posición: si un clip cambia de
  // sitio o falta, compararlos por orden desalinearía todos los siguientes.
  const used = new Set<number>();
  const partner = ca.map((a) => {
    let best = -1;
    let bestOverlap = 0.5;
    cb.forEach((b, j) => {
      const overlap = Math.min(a.end_sec, b.end_sec) - Math.max(a.start_sec, b.start_sec);
      if (!used.has(j) && overlap > bestOverlap) {
        bestOverlap = overlap;
        best = j;
      }
    });
    if (best >= 0) used.add(best);
    return best;
  });
  const drifts: number[] = [];
  const rows = [
    ...ca.map((a, i) => [a, partner[i] >= 0 ? cb[partner[i]] : undefined, `${i + 1}${partner[i] >= 0 ? ` ↔ ${partner[i] + 1}` : ''}`] as const),
    ...cb.filter((_, j) => !used.has(j)).map((b) => [undefined, b, `— ↔ ${cb.indexOf(b) + 1}`] as const),
  ];
  for (const [a, b, label] of rows) {
    const ds = a && b ? b.start_sec - a.start_sec : null;
    const de = a && b ? b.end_sec - a.end_sec : null;
    if (ds !== null && de !== null) drifts.push(Math.abs(ds), Math.abs(de));
    out(
      row([
        label,
        a ? `${fmt(a.start_sec, 2)}–${fmt(a.end_sec, 2)}` : '—',
        b ? `${fmt(b.start_sec, 2)}–${fmt(b.end_sec, 2)}` : '—',
        ds === null ? '—' : `${ds >= 0 ? '+' : ''}${ds.toFixed(2)}`,
        de === null ? '—' : `${de >= 0 ? '+' : ''}${de.toFixed(2)}`,
        `${a?.room || a?.room_type || '—'} / ${b?.room || b?.room_type || '—'}`,
        `${a?.text_layout ?? '—'} / ${b?.text_layout ?? '—'}`,
        `${a?.caption || '·'} / ${b?.caption || '·'}`,
      ]),
    );
  }
  const matched = partner.filter((j) => j >= 0).length;
  const sameOrder = partner.filter((j) => j >= 0).every((j, k, list) => k === 0 || j > list[k - 1]);
  out(`\nPlanos de A presentes en B: ${matched}/${ca.length} · planos nuevos en B: ${cb.length - used.size} · mismo orden: ${sameOrder ? 'sí' : 'no'}.`);
  if (drifts.length) out(`Desplazamiento medio de los cortes del mismo plano: ${(drifts.reduce((s, d) => s + d, 0) / drifts.length).toFixed(2)} s (máximo ${Math.max(...drifts).toFixed(2)} s).`);

  // Salida
  out(`\n## Archivo final\n`);
  out(row(['', 'A', 'B']));
  out(row(['---', '---', '---']));
  const oa = ra.output ?? {};
  const ob = rb.output ?? {};
  out(row(['Duración medida (s)', fmt(oa.probe?.duration, 3), fmt(ob.probe?.duration, 3)]));
  out(row(['Diferencia con la prevista (s)', fmt(oa.duration_delta, 3), fmt(ob.duration_delta, 3)]));
  out(row(['Fotogramas (reales / previstos)', `${fmt(oa.probe?.video?.nb_frames)} / ${fmt(oa.expected_frames)}`, `${fmt(ob.probe?.video?.nb_frames)} / ${fmt(ob.expected_frames)}`]));
  out(row(['Resolución', `${oa.probe?.video?.width ?? '—'}x${oa.probe?.video?.height ?? '—'}`, `${ob.probe?.video?.width ?? '—'}x${ob.probe?.video?.height ?? '—'}`]));
  out(row(['Píxel / rango', `${oa.probe?.video?.pix_fmt ?? '—'} / ${oa.probe?.video?.color?.range ?? '—'}`, `${ob.probe?.video?.pix_fmt ?? '—'} / ${ob.probe?.video?.color?.range ?? '—'}`]));
  out(row(['Tamaño (MB)', fmt((oa.probe?.size_bytes ?? NaN) / 1048576, 2), fmt((ob.probe?.size_bytes ?? NaN) / 1048576, 2)]));
  out(row(['Audio', oa.probe?.audio ? 'sí' : 'no', ob.probe?.audio ? 'sí' : 'no']));

  // Avisos y auditoría (fase 2)
  out(`\n## Avisos y auditoría del MP4\n`);
  out(row(['', 'A', 'B']));
  out(row(['---', '---', '---']));
  out(row(['Sonoridad (LUFS)', fmt(ra.audit?.loudness?.integrated_lufs, 1), fmt(rb.audit?.loudness?.integrated_lufs, 1)]));
  out(row(['Pico (dBTP)', fmt(ra.audit?.loudness?.true_peak_dbtp, 1), fmt(rb.audit?.loudness?.true_peak_dbtp, 1)]));
  out(row(['Tramos en negro', ra.audit ? ra.audit.black.length : '—', rb.audit ? rb.audit.black.length : '—']));
  out(row(['Tramos congelados', ra.audit ? ra.audit.freeze.length : '—', rb.audit ? rb.audit.freeze.length : '—']));
  out(row(['Avisos', (ra.warnings ?? []).length, (rb.warnings ?? []).length]));
  for (const [name, list] of [['A', ra.warnings], ['B', rb.warnings]] as const) for (const w of list ?? []) out(`- ${name}: ${w}`);

  // Visual
  out(`\n## Parecido visual (SSIM de las capturas, 1 = idéntico)\n`);
  const stillsA = existsSync(path.join(A, 'stills')) ? readdirSync(path.join(A, 'stills')).filter((f) => f.endsWith('.jpg')) : [];
  const common = stillsA.filter((f) => existsSync(path.join(B, 'stills', f))).sort();
  if (!common.length) out('Sin capturas comunes.');
  else {
    const scores: Array<[string, number]> = [];
    for (const f of common) {
      const s = await ssim(path.join(A, 'stills', f), path.join(B, 'stills', f));
      if (s !== null) scores.push([f, s]);
    }
    const mean = scores.reduce((s, [, v]) => s + v, 0) / Math.max(1, scores.length);
    out(`Media ${mean.toFixed(3)} en ${scores.length} capturas. Las menos parecidas:\n`);
    for (const [f, s] of [...scores].sort((x, y) => x[1] - y[1]).slice(0, 5)) out(`- ${f.replace(/^t0*/, 's ').replace('.jpg', '')}: ${s.toFixed(3)}`);
    out(`\nCon IA, cortes distintos dan SSIM bajos aunque la calidad sea la misma: úsalo sobre todo cuando A y B comparten el mismo plan.`);
  }

  const report = lines.join('\n');
  if (outFile) {
    writeFileSync(path.resolve(outFile), `${report}\n`);
    console.log(`Informe escrito en ${outFile}`);
  } else console.log(report);
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
