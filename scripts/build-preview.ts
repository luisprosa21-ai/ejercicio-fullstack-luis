/**
 * Empaqueta el visor del editor (preview/index.tsx → public/preview/preview.js) con esbuild.
 * Uso: npm run preview:build (se ejecuta solo antes de npm run dev y npm start) · npm run preview:build -- --watch
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import type * as Esbuild from 'esbuild';

const ROOT = path.resolve(__dirname, '..');
const watch = process.argv.includes('--watch');

const options: Esbuild.BuildOptions = {
  entryPoints: [path.join(ROOT, 'preview', 'index.tsx')],
  outfile: path.join(ROOT, 'public', 'preview', 'preview.js'),
  bundle: true,
  minify: !watch,
  sourcemap: watch ? 'inline' : false,
  format: 'iife',
  globalName: 'ReelPreview',
  target: ['es2020'],
  jsx: 'automatic',
  legalComments: 'none',
  define: { 'process.env.NODE_ENV': JSON.stringify(watch ? 'development' : 'production') },
  logLevel: 'warning',
};

(async () => {
  const started = Date.now();
  let esbuild: typeof Esbuild;
  try {
    esbuild = await import('esbuild');
  } catch {
    // Instalación sin devDependencies (npm ci --omit=dev): el visor ya viene empaquetado (Docker) o falta,
    // y el editor funciona igualmente sin vista previa. No se bloquea el arranque.
    const out = options.outfile as string;
    console.warn(
      existsSync(out)
        ? '[preview] esbuild no está instalado: se usa el visor ya empaquetado.'
        : '[preview] esbuild no está instalado y falta public/preview/preview.js: el editor funcionará sin vista previa (npm install para generarla).',
    );
    return;
  }
  if (watch) {
    const ctx = await esbuild.context(options);
    await ctx.watch();
    console.log('[preview] vigilando cambios en preview/, remotion/ y src/ (Ctrl+C para salir)');
    return;
  }
  const result = await esbuild.build({ ...options, metafile: true });
  const bytes = Object.values(result.metafile!.outputs).reduce((sum, o) => sum + o.bytes, 0);
  console.log(`[preview] public/preview/preview.js · ${(bytes / 1024).toFixed(0)} KB · ${Date.now() - started} ms`);
})().catch((err) => {
  console.error('[preview] no se pudo empaquetar el visor:', err.message);
  process.exit(1);
});
