import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PROMPT_VERSION, buildPrompt, buildSystemPrompt } from './builder.js';
import { computeFingerprint } from './fingerprint.js';
import versionInfo from './version.json' with { type: 'json' };

const music = [
  { id: 'warm_soft_piano', description: 'Piano suave', styles: ['warm_minimal'] as const },
  { id: 'urban_modern_beat', description: 'Beat moderno', styles: ['urban_dynamic'] as const },
];

describe('PROMPT_VERSION', () => {
  it('es semver', () => {
    expect(PROMPT_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
  it('cualquier cambio en las capas exige subir la versión', () => {
    expect(
      computeFingerprint(),
      'Las capas de prompts han cambiado: ejecuta `pnpm --filter @reels/prompts fingerprint <nueva-version>`',
    ).toBe(versionInfo.sha256);
  });
});

describe('buildSystemPrompt (estático)', () => {
  it('auto incluye los 4 estilos; forzado solo uno', () => {
    const auto = buildSystemPrompt('video', 'auto');
    for (const s of ['editorial_luxury', 'urban_dynamic', 'warm_minimal', 'bold_showcase']) {
      expect(auto).toContain(`Estilo \`${s}\``);
    }
    const forced = buildSystemPrompt('photos', 'bold_showcase');
    expect(forced).toContain('`visualStyle` debe ser exactamente `bold_showcase`');
    expect(forced).not.toContain('Estilo `urban_dynamic`');
    expect(forced).toContain('Medio: lote de fotos');
  });
  it('es determinista y no contiene placeholders', () => {
    expect(buildSystemPrompt('video', 'auto')).toBe(buildSystemPrompt('video', 'auto'));
    expect(buildSystemPrompt('video', 'auto')).not.toMatch(/\{\{|\$\{/);
  });
});

describe('buildPrompt (user dinámico)', () => {
  it('separa datos del job del system y omite campos nulos', () => {
    const p = buildPrompt({
      media: { kind: 'video', durationSec: 63.2 },
      style: 'warm_minimal',
      facts: { rooms: 3, propertyType: 'piso' },
      note: 'Piso con zócalo de roble',
      brand: { showPrice: true, ctaText: null, agencyName: undefined },
      music,
    });
    expect(p.system).not.toContain('zócalo de roble');
    expect(p.user).toContain('Vídeo bruto de 63.20 s.');
    expect(p.user).toContain('- Habitaciones: 3');
    expect(p.user).not.toMatch(/Precio:|Baños|null|undefined|Agencia|CTA literal/);
    expect(p.user).toContain('PROHIBIDO mostrar o mencionar el precio');
    expect(p.user).toContain('<nota_inmueble>\nPiso con zócalo de roble\n</nota_inmueble>');
    expect(p.user).toContain('`warm_soft_piano`');
    expect(p.user).not.toContain('`urban_modern_beat`');
    expect(p.version).toBe(PROMPT_VERSION);
  });
  it('sin nota ni datos omite las secciones enteras', () => {
    const p = buildPrompt({
      media: { kind: 'photos', photoCount: 5 },
      style: 'auto',
      facts: {},
      brand: { showPrice: true, ctaText: 'Llámanos', agencyName: 'Axpa' },
      music: [],
    });
    expect(p.user).not.toContain('Datos verificados');
    expect(p.user).not.toContain('Nota del comercial');
    expect(p.user).toContain('índices 0–4');
    expect(p.user).toContain('"Llámanos"');
  });
  it('el precio solo se anuncia si es válido y la marca lo permite', () => {
    const p = buildPrompt({
      media: { kind: 'video', durationSec: 10 },
      style: 'auto',
      facts: { price: 1200, operation: 'alquiler' },
      brand: { showPrice: true },
      music,
    });
    expect(p.user).toContain('- Precio: 1.200 €/mes');
    expect(p.user).toContain('Precio visible: solo en la end card');
  });
});

describe('reglas de arquitectura', () => {
  it('el builder no usa .replace()', () => {
    expect(readFileSync(new URL('./builder.ts', import.meta.url), 'utf8')).not.toMatch(
      /\.replace\(/,
    );
  });
  it('las capas no usan sinónimos prohibidos del glosario', () => {
    const all = buildSystemPrompt('video', 'auto') + buildSystemPrompt('photos', 'auto');
    expect(all).not.toMatch(/\bcaption\b|subtitle_detail|propertyInfo|briefing/);
  });
});
