import { describe, expect, it } from 'vitest';
import { ctaFontSize, fitTwoLines, hookTiming, kenBurnsAt, musicVolume } from './layout.js';

describe('fitTwoLines', () => {
  it('nunca produce más de 2 líneas y respeta el mínimo', () => {
    const r = fitTwoLines('Ático con vistas al mar Mediterráneo y terraza', {
      base: 92,
      min: 60,
      charEm: 0.5,
      maxWidth: 840,
    });
    expect(r.lines.length).toBeLessThanOrEqual(2);
    expect(r.fontSize).toBeGreaterThanOrEqual(60);
    expect(r.fontSize).toBeLessThanOrEqual(92);
  });
  it('un texto corto queda en una línea al tamaño base', () => {
    expect(fitTwoLines('Salón', { base: 92, min: 60, charEm: 0.5, maxWidth: 840 })).toEqual({
      lines: ['Salón'],
      fontSize: 92,
    });
  });
});

describe('hookTiming', () => {
  it('clean_reveal_side espera 0,5 s y quick_flash hace punch-in de 0,3 s', () => {
    expect(hookTiming('clean_reveal_side').textDelay).toBe(15);
    expect(hookTiming('quick_flash')).toMatchObject({ textDelay: 9, punchIn: 9 });
    expect(hookTiming('full_centered').textDelay).toBe(0);
  });
});

describe('kenBurnsAt', () => {
  it('zoom_in crece y zoom_out decrece', () => {
    expect(kenBurnsAt('zoom_in', 1, 1.03).scale).toBeGreaterThan(
      kenBurnsAt('zoom_in', 0, 1.03).scale,
    );
    expect(kenBurnsAt('zoom_out', 1, 1.03).scale).toBeLessThan(
      kenBurnsAt('zoom_out', 0, 1.03).scale,
    );
  });
  it('los paneos cruzan el centro', () => {
    expect(kenBurnsAt('pan_left', 0, 1.03).x).toBe(-kenBurnsAt('pan_left', 1, 1.03).x);
  });
});

describe('musicVolume / ctaFontSize', () => {
  it('fade-in, meseta y 0 en el último frame', () => {
    expect(musicVolume(0, 300)).toBe(0);
    expect(musicVolume(150, 300)).toBeCloseTo(0.9);
    expect(musicVolume(299, 300)).toBe(0);
  });
  it('reduce el CTA largo hasta 30 px', () => {
    expect(ctaFontSize('Pide información')).toBe(48);
    expect(ctaFontSize('x'.repeat(60))).toBe(30);
  });
});
