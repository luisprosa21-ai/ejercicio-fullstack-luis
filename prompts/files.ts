import { readFileSync } from 'node:fs';

/** Capas de prompt en disco. Única lista de ficheros que el builder puede leer. */
export const PROMPT_FILES = {
  base: {
    video: 'base/video.md',
    photos: 'base/photos.md',
    editorialCore: 'base/editorial-core.md',
    security: 'base/security.md',
    review: 'base/review.md',
  },
  styles: {
    editorial_luxury: 'styles/editorial-luxury.md',
    urban_dynamic: 'styles/urban-dynamic.md',
    warm_minimal: 'styles/warm-minimal.md',
    bold_showcase: 'styles/bold-showcase.md',
  },
} as const;

export function readLayer(relativePath: string): string {
  // Normaliza CRLF → LF: la huella y el prompt deben ser idénticos en Windows y Linux.
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8')
    .replace(/\r\n?/g, '\n')
    .trim();
}

export function allLayerPaths(): string[] {
  return [...Object.values(PROMPT_FILES.base), ...Object.values(PROMPT_FILES.styles)];
}
