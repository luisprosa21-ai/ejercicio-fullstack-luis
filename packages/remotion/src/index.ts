import { fileURLToPath } from 'node:url';

/** Ruta del entry point para @remotion/bundler (lo usa el worker). */
export const REMOTION_ENTRY = fileURLToPath(new URL('./entry.ts', import.meta.url));
export const COMPOSITION_ID = 'Reel';

/**
 * Webpack necesita resolver los imports `.js` de los paquetes TS del monorepo.
 * Se aplica en el bundle del worker y en remotion.config.ts (Studio).
 */
export function webpackExtensionAlias<T extends { resolve?: object }>(config: T): T {
  return {
    ...config,
    resolve: {
      ...config.resolve,
      extensionAlias: { '.js': ['.ts', '.tsx', '.js'] },
    },
  };
}
