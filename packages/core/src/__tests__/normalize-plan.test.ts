import { describe, expect, it } from 'vitest';
import { DEFAULT_BRAND_KIT } from '../schemas/brand-kit.js';
import { geminiResponseSchema } from '../schemas/gemini-schema.js';
import { PlanValidationError, normalizePlan } from '../rules/normalize-plan.js';
import { planToProps, propsDurationInFrames } from '../rules/to-props.js';
import { END_CARD_FRAMES } from '../timeline.js';
import { NOTE, photoAiPlan, videoAiPlan } from './fixtures.js';

const music = new Set(['default_fallback', 'warm_soft_piano']);

describe('normalizePlan (vídeo)', () => {
  const plan = normalizePlan(videoAiPlan(), {
    mediaKind: 'video',
    durationSec: 60,
    facts: { rooms: 3 },
    note: NOTE,
    brandKit: DEFAULT_BRAND_KIT,
    forcedStyle: null,
    availableMusicIds: music,
  });
  it('produce un ReelPlan válido con datos verificados', () => {
    expect(plan.property).toMatchObject({
      rooms: 3,
      bathrooms: 2,
      price: 245000,
      location: 'Valencia',
    });
    expect(plan.endCard.detailsLine).toBe('3 hab · 2 baños · 95 m² · 245.000 €');
    expect(plan.musicId).toBe('warm_soft_piano');
  });
  it('aplica el Quality Gate (pasillo) y rescata el hero del inventario', () => {
    expect(plan.clips.some((c) => c.room === 'pasillo')).toBe(false);
    expect(plan.clips.some((c) => c.title === 'terraza con vistas')).toBe(true);
    expect(plan.warnings.some((w) => w.includes('Quality Gate'))).toBe(true);
  });
  it('fuerza estilo y oculta precio si la marca lo pide', () => {
    const p = normalizePlan(videoAiPlan(), {
      mediaKind: 'video',
      durationSec: 60,
      facts: {},
      note: NOTE,
      brandKit: { ...DEFAULT_BRAND_KIT, showPrice: false, ctaText: 'Llama al 600 000 000' },
      forcedStyle: 'bold_showcase',
      availableMusicIds: music,
    });
    expect(p.visualStyle).toBe('bold_showcase');
    expect(p.showPrice).toBe(false);
    expect(p.endCard.detailsLine).not.toContain('€');
    expect(p.endCard.cta).toBe('Llama al 600 000 000');
    expect(p.musicId).toBe('default_fallback');
  });
  it('con showPrice: false descarta copy con la cifra del precio sin €', () => {
    const p = normalizePlan(
      videoAiPlan({
        hookTitle: 'Desde 245.000',
        endCard: { headline: 'Casa en Valencia', detailsLine: '', cta: 'Desde 245.000' },
      }),
      {
        mediaKind: 'video',
        durationSec: 60,
        facts: {},
        note: NOTE,
        brandKit: { ...DEFAULT_BRAND_KIT, showPrice: false },
        forcedStyle: null,
        availableMusicIds: music,
      },
    );
    expect(p.showPrice).toBe(false);
    expect(p.hookTitle).not.toContain('245');
    expect(p.endCard.cta).not.toContain('245');
    expect(p.warnings.some((w) => w.startsWith('hookTitle eliminado: precio'))).toBe(true);
  });
  it('lanza PlanValidationError si la IA no cumple el esquema', () => {
    expect(() =>
      normalizePlan(
        { clips: [] },
        {
          mediaKind: 'video',
          durationSec: 10,
          facts: {},
          brandKit: DEFAULT_BRAND_KIT,
          forcedStyle: null,
          availableMusicIds: music,
        },
      ),
    ).toThrow(PlanValidationError);
  });
});

describe('normalizePlan (fotos) + planToProps', () => {
  const plan = normalizePlan(photoAiPlan(), {
    mediaKind: 'photos',
    photoCount: 6,
    facts: { location: 'Marbella' },
    brandKit: DEFAULT_BRAND_KIT,
    forcedStyle: null,
    availableMusicIds: new Set(),
  });
  it('sanea el lote y descarta precio inexistente', () => {
    expect(plan.clips.map((c) => (c.kind === 'photo' ? c.photoIndex : -1))).toEqual([0, 1, 2, 4]);
    expect(plan.showPrice).toBe(false);
    expect(plan.endCard.headline).toBe('Ático único');
    expect(plan.musicId).toBe('none');
  });
  it('genera props Remotion coherentes con la línea de tiempo', () => {
    const props = planToProps(plan, DEFAULT_BRAND_KIT, {
      videoClipSrc: (i) => `clip_${i}.mp4`,
      photoSrc: (i) => `photo_${i}.jpg`,
      musicSrc: 'music.mp3',
      endCardBackgroundSrc: null,
      logoSrc: null,
    });
    expect(props.clips[0]!.title).toBe(plan.hookTitle);
    expect(props.clips[0]!.transitionInFrames).toBe(0);
    expect(props.musicSrc).toBeNull();
    expect(props.brand.fonts.title).toBe('Playfair Display');
    const body = props.clips.reduce(
      (a, c, i) => a + c.durationInFrames - (i ? c.transitionInFrames : 0),
      0,
    );
    expect(propsDurationInFrames(props)).toBe(
      body + END_CARD_FRAMES - props.endCard.transitionInFrames,
    );
  });
});

describe('geminiResponseSchema', () => {
  it('se genera desde Zod, sin $schema y con valueInventory antes que clips', () => {
    const s = geminiResponseSchema('video') as {
      properties: Record<string, unknown>;
      $schema?: string;
    };
    expect(s.$schema).toBeUndefined();
    const keys = Object.keys(s.properties);
    expect(keys.indexOf('valueInventory')).toBeLessThan(keys.indexOf('clips'));
    expect(JSON.stringify(s)).not.toMatch(/caption|subtitle_detail|propertyInfo|briefing/);
  });
});
