import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * Carga .env (sin dependencias, con process.loadEnvFile de Node ≥ 20.12) antes que cualquier otro módulo:
 * por eso server.ts lo importa en primer lugar. Las variables ya definidas en el entorno tienen prioridad.
 */
const ENV_FILE = path.resolve(__dirname, '..', '.env');
if (existsSync(ENV_FILE) && typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile(ENV_FILE);
  } catch (err) {
    console.warn(`[env] No se pudo leer .env: ${(err as Error).message}`);
  }
}
