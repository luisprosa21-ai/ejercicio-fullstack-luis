import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { allLayerPaths, readLayer } from './files.ts';

/** Huella de todas las capas: si cambia, hay que subir PROMPT_VERSION (lo vigila builder.test.ts). */
export function computeFingerprint(): string {
  const hash = createHash('sha256');
  for (const p of allLayerPaths()) hash.update(`${p}\n${readLayer(p)}\n`);
  return hash.digest('hex');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const version = process.argv[2];
  if (!version) throw new Error('Uso: pnpm --filter @reels/prompts fingerprint <nueva-version>');
  writeFileSync(
    new URL('./version.json', import.meta.url),
    `${JSON.stringify({ version, sha256: computeFingerprint() }, null, 2)}\n`,
  );
}
