import { existsSync, readFileSync, watchFile } from 'node:fs';
import path from 'node:path';

/**
 * Carga .env antes que cualquier otro módulo (server.ts lo importa en primer lugar) y lo vuelve a leer
 * cuando cambia: editar AI_PROVIDER, GEMINI_* o RENDER_ENGINE se aplica al siguiente trabajo sin
 * reiniciar el servidor (`tsx watch` no vigila archivos que empiezan por punto).
 * Las variables definidas en el entorno del sistema tienen prioridad sobre las del archivo.
 */
const ENV_FILE = path.resolve(__dirname, '..', '.env');
// Variables que ya existían antes de leer .env: el archivo nunca las sobrescribe.
const systemKeys = new Set(Object.keys(process.env));
let fileKeys = new Set<string>();

/** Lector propio (sin depender de la versión de Node): KEY=valor, #comentarios, comillas y CRLF de Windows. */
export function parseEnv(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of content.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    const quoted = value.match(/^(['"])(.*)\1$/);
    value = quoted ? quoted[2] : value.replace(/\s+#.*$/, '').trim();
    out[match[1]] = value;
  }
  return out;
}

export const envFileStatus: { loaded: boolean; error: string | null; reloads: number } = { loaded: false, error: null, reloads: 0 };

function applyEnvFile(): void {
  if (!existsSync(ENV_FILE)) {
    for (const key of fileKeys) delete process.env[key];
    fileKeys = new Set();
    envFileStatus.loaded = false;
    return;
  }
  try {
    const parsed = parseEnv(readFileSync(ENV_FILE, 'utf8'));
    const next = new Set(Object.keys(parsed).filter((k) => !systemKeys.has(k)));
    for (const key of fileKeys) if (!next.has(key)) delete process.env[key];
    for (const key of next) process.env[key] = parsed[key];
    fileKeys = next;
    envFileStatus.loaded = true;
    envFileStatus.error = null;
  } catch (err) {
    envFileStatus.error = (err as Error).message;
    console.warn(`[env] No se pudo leer .env: ${envFileStatus.error}`);
  }
}

applyEnvFile();

const listeners: Array<() => void> = [];
export function onEnvReload(listener: () => void): void {
  listeners.push(listener);
}

// Sondeo cada segundo (fs.watchFile): funciona igual en Windows, Linux y carpetas montadas.
watchFile(ENV_FILE, { interval: 1000 }, (curr, prev) => {
  if (curr.mtimeMs === prev.mtimeMs && curr.size === prev.size) return;
  applyEnvFile();
  envFileStatus.reloads++;
  for (const listener of listeners) listener();
}).unref();
