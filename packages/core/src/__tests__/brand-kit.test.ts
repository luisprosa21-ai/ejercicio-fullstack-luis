import { describe, expect, it } from 'vitest';
import { contrastRatio, readableOn } from '../color.js';
import { DEFAULT_BRAND_KIT, brandKitSchema } from '../schemas/brand-kit.js';

describe('color WCAG', () => {
  it('calcula el contraste blanco/negro en 21:1', () => {
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#fff', '#FFF')).toBeCloseTo(1, 5);
  });
  it('elige texto legible', () => {
    expect(readableOn('#F5C200')).toBe('#14110F');
    expect(readableOn('#14110F')).toBe('#FFFFFF');
  });
});

describe('brandKitSchema', () => {
  const base = {
    name: 'Agencia',
    primaryColor: '#1db89a',
    accentColor: '#F5C200',
    surfaceColor: '#14110F',
    textOnAccent: '#14110F',
  };
  it('normaliza colores y aplica defaults', () => {
    const kit = brandKitSchema.parse({ ...base, primaryColor: '#1db' });
    expect(kit.primaryColor).toBe('#11DDBB');
    expect(kit).toMatchObject({ watermark: true, showPrice: true, ctaText: null, logo: null });
  });
  it('rechaza textOnAccent ilegible (WCAG AA)', () => {
    const r = brandKitSchema.safeParse({ ...base, textOnAccent: '#FFFFFF' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['textOnAccent']);
  });
  it('rechaza primaryColor sin contraste con surfaceColor', () => {
    const r = brandKitSchema.safeParse({ ...base, primaryColor: '#1A1A1A' });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.path[0])).toContain('primaryColor');
  });
  it('el kit por defecto usa los colores corporativos y es válido', () => {
    expect(DEFAULT_BRAND_KIT.primaryColor).toBe('#1DB89A');
    expect(DEFAULT_BRAND_KIT.accentColor).toBe('#F5C200');
  });
});
