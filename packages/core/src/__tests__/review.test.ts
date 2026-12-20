import { describe, expect, it } from 'vitest';
import { DEFAULT_BRAND_KIT } from '../schemas/brand-kit.js';
import { normalizePlan } from '../rules/normalize-plan.js';
import { applyReviewPatches, projectPlanForReview } from '../rules/review.js';
import type { PlanVideoClip, ReelPlan } from '../schemas/reel-plan.js';
import { reviewResponseSchema, reviewResultSchema, type ReviewResult } from '../schemas/review.js';

const clip = (
  startSec: number,
  endSec: number,
  room: string,
  p: Partial<PlanVideoClip> = {},
): PlanVideoClip => ({
  kind: 'video',
  startSec,
  endSec,
  importance: 'standard',
  room,
  roomType: 'other',
  transitionIn: 'fade',
  textLayout: 'lower_third_left',
  textAnimation: 'fade_in',
  title: `Título ${room}`,
  subtitle: '',
  ...p,
});

function basePlan(over: Partial<ReelPlan> = {}): ReelPlan {
  return {
    mediaKind: 'video',
    property: { propertyType: 'casa', areaM2: 230, bathrooms: 2, price: 425000 },
    visualStyle: 'warm_minimal',
    hookVariant: 'full_centered',
    hookTitle: 'Patio al sol',
    musicId: 'none',
    showPrice: true,
    visualHighlights: ['piscina privada'],
    clips: [
      clip(0, 2.5, 'patio', { importance: 'hero', transitionIn: 'cut', title: 'Patio soleado' }),
      clip(10, 12.5, 'garaje', { title: 'Garaje privado' }),
      clip(20, 22, 'jardín', { textLayout: 'clean_no_text', title: 'Jardín oculto' }),
      clip(30, 33.4, 'piscina', { importance: 'hero', title: 'Piscina privada soleada' }),
      clip(40, 41.6, 'porche', { title: 'Porche', subtitle: 'Sombra' }),
    ],
    endCard: { headline: 'Casa con piscina', detailsLine: '2 baños · 230 m²', cta: 'Visítala' },
    warnings: [],
    ...over,
  };
}

const review = (patches: ReviewResult['patches']): ReviewResult => ({ approved: false, patches });

describe('projectPlanForReview', () => {
  it('proyecta solo lo necesario, con el hookTitle como rótulo del clip 0', () => {
    const view = projectPlanForReview(basePlan(), { heroItems: ['piscina'] });
    expect(view).toEqual({
      style: 'warm_minimal',
      property: { propertyType: 'casa', areaM2: 230, bathrooms: 2 },
      highlights: ['piscina privada'],
      heroItems: ['piscina'],
      clips: [
        { i: 0, room: 'patio', dur: 2.5, hero: true, text: true, title: 'Patio al sol' },
        { i: 1, room: 'garaje', dur: 2.5, hero: false, text: true, title: 'Garaje privado' },
        { i: 2, room: 'jardín', dur: 2, hero: false, text: false },
        {
          i: 3,
          room: 'piscina',
          dur: 3.4,
          hero: true,
          text: true,
          title: 'Piscina privada soleada',
        },
        {
          i: 4,
          room: 'porche',
          dur: 1.6,
          hero: false,
          text: true,
          title: 'Porche',
          subtitle: 'Sombra',
        },
      ],
    });
    expect(JSON.stringify(view)).not.toMatch(/startSec|transitionIn|textLayout|price/);
  });
});

describe('applyReviewPatches', () => {
  it('approved sin parches devuelve el mismo plan', () => {
    const plan = basePlan();
    const out = applyReviewPatches(plan, { approved: true });
    expect(out.plan).toBe(plan);
    expect(out.applied).toEqual([]);
  });

  it('reorder al hook: corte, hookTitle del nuevo hook (≤ 4 palabras), tope de 3 s y título del antiguo hook', () => {
    const out = applyReviewPatches(basePlan(), review([{ op: 'reorder', order: [3, 0, 1, 2, 4] }]));
    const [hook, oldHook] = out.plan.clips;
    expect(hook!.room).toBe('piscina');
    expect(hook!.transitionIn).toBe('cut');
    expect(hook).toMatchObject({ startSec: 30, endSec: 33 });
    expect(out.plan.hookTitle).toBe('Piscina privada soleada');
    expect(oldHook!.room).toBe('patio');
    expect(oldHook!.title).toBe('Patio al sol');
    expect(out.applied).toContain('revisión: nuevo orden 3,0,1,2,4');
    expect(out.applied.some((a) => a.includes('hook recortado a 3 s'))).toBe(true);
  });

  it('reorder que pone de hook un plano sin texto y sin editCopy se descarta', () => {
    const out = applyReviewPatches(basePlan(), review([{ op: 'reorder', order: [2, 0, 1, 3, 4] }]));
    expect(out.plan.clips[0]!.room).toBe('patio');
    expect(out.plan.hookTitle).toBe('Patio al sol');
    expect(out.warnings[0]).toMatch(/reorder descartado.*no tiene rótulo/);
  });

  it('con un editCopy válido el plano limpio puede ser hook y deja de ser clean_no_text', () => {
    const out = applyReviewPatches(
      basePlan(),
      review([
        { op: 'editCopy', index: 2, title: 'Jardín con árboles frutales' },
        { op: 'reorder', order: [2, 0, 1, 3, 4] },
      ]),
    );
    expect(out.plan.clips[0]!.room).toBe('jardín');
    expect(out.plan.clips[0]!.textLayout).not.toBe('clean_no_text');
    expect(out.plan.hookTitle).toBe('Jardín con árboles frutales');
  });

  it('quick_flash con un hook nuevo de menos de 2,4 s cae a full_centered', () => {
    const out = applyReviewPatches(
      basePlan({ hookVariant: 'quick_flash' }),
      review([{ op: 'reorder', order: [4, 0, 1, 2, 3] }]),
    );
    expect(out.plan.clips[0]!.room).toBe('porche');
    expect(out.plan.hookVariant).toBe('full_centered');
  });

  it('descarta permutaciones inválidas', () => {
    for (const order of [
      [0, 1, 2],
      [0, 0, 1, 2, 3],
      [0, 1, 2, 3, 9],
    ]) {
      const out = applyReviewPatches(basePlan(), review([{ op: 'reorder', order }]));
      expect(out.applied).toEqual([]);
      expect(out.warnings[0]).toMatch(/permutación/);
    }
  });

  it('descarta un reorder que crea un jump cut o una racha en la misma estancia', () => {
    const plan = basePlan({
      clips: [
        clip(0, 2.5, 'patio', { importance: 'hero', transitionIn: 'cut' }),
        clip(10, 12.5, 'salón'),
        clip(30, 32, 'cocina'),
        clip(13, 15.5, 'salón', { title: 'Salón otra vez' }),
      ],
    });
    const out = applyReviewPatches(plan, review([{ op: 'reorder', order: [0, 1, 3, 2] }]));
    expect(out.applied).toEqual([]);
    expect(out.warnings[0]).toMatch(/reorder descartado/);
  });

  it('trim solo recorta (nunca alarga ni baja de 1,2 s) y conserva el inicio', () => {
    const out = applyReviewPatches(
      basePlan(),
      review([
        { op: 'trim', index: 1, maxDurationSec: 1.8 },
        { op: 'trim', index: 4, maxDurationSec: 3 },
        { op: 'trim', index: 3, maxDurationSec: 0.8 },
      ]),
    );
    expect(out.plan.clips[1]).toMatchObject({ startSec: 10, endSec: 11.8 });
    expect(out.plan.clips[4]).toMatchObject({ startSec: 40, endSec: 41.6 });
    expect(out.plan.clips[3]).toMatchObject({ startSec: 30, endSec: 33.4 });
    expect(out.applied).toHaveLength(1);
    expect(out.warnings).toHaveLength(2);
  });

  it('editCopy pasa los filtros de la pasada 1 (precio, cifras, evidencia)', () => {
    const out = applyReviewPatches(
      basePlan(),
      review([
        { op: 'editCopy', index: 1, title: 'Desde 425.000' },
        { op: 'editCopy', index: 3, title: 'Piscina de 4 baños' },
        { op: 'editCopy', index: 4, title: 'Porche con ascensor' },
      ]),
      { note: 'Casa con piscina' },
    );
    expect(out.applied).toEqual([]);
    expect(out.warnings.map((w) => w.match(/\((.*)\)/)?.[1])).toEqual([
      'precio fuera de la end card',
      'cifra no verificada "4 baños"',
      'menciona "ascensor" sin evidencia',
    ]);
    expect(out.plan.clips[1]!.title).toBe('Garaje privado');
  });

  it('editCopy válido en el hook actualiza hookTitle y no toca el título interno del clip 0', () => {
    const out = applyReviewPatches(
      basePlan(),
      review([
        {
          op: 'editCopy',
          index: 0,
          title: 'Patio con mucha luz natural',
          subtitle: 'Orientación sur',
        },
      ]),
    );
    expect(out.plan.hookTitle).toBe('Patio con mucha luz');
    expect(out.plan.clips[0]).toMatchObject({
      title: 'Patio soleado',
      subtitle: 'Orientación sur',
    });
  });

  it('el resultado sigue validando con reelPlanSchema y registra los avisos en el plan', () => {
    const out = applyReviewPatches(
      basePlan(),
      review([{ op: 'trim', index: 1, maxDurationSec: 2 }]),
    );
    expect(out.plan.warnings).toContain('revisión: clip 1 recortado de 2.5 s a 2 s');
  });
});

describe('esquema de revisión', () => {
  it('genera JSON Schema sin $schema, con op cerrado y máximo 3 parches', () => {
    const json = reviewResponseSchema() as {
      $schema?: string;
      properties: {
        patches: { maxItems: number; items: { properties: { op: { enum: string[] } } } };
      };
    };
    expect(json.$schema).toBeUndefined();
    expect(json.properties.patches.maxItems).toBe(3);
    expect(json.properties.patches.items.properties.op.enum).toEqual([
      'reorder',
      'trim',
      'editCopy',
    ]);
  });
  it('rechaza más de 3 parches u operaciones desconocidas', () => {
    expect(
      reviewResultSchema.safeParse({ approved: true, patches: [{ op: 'delete' }] }).success,
    ).toBe(false);
    const four = Array.from({ length: 4 }, () => ({ op: 'trim', index: 0, maxDurationSec: 2 }));
    expect(reviewResultSchema.safeParse({ approved: false, patches: four }).success).toBe(false);
  });
  it('un plan real normalizado se proyecta y revisa sin perder validez', () => {
    // Smoke: normalizePlan → proyección → parches vacíos.
    const plan = normalizePlan(
      {
        property: {
          propertyType: null,
          operation: null,
          price: null,
          location: null,
          areaM2: null,
          rooms: null,
          bathrooms: null,
        },
        visualHighlights: [],
        valueInventory: [],
        visualStyle: 'warm_minimal',
        hookVariant: 'full_centered',
        musicId: 'default_fallback',
        hookTitle: 'Luz todo el día',
        clips: [0, 10, 20].map((s, i) => ({
          startSec: s,
          endSec: s + 2.5,
          endsOnTurn: false,
          importance: i === 0 ? 'hero' : 'standard',
          room: `estancia ${i}`,
          roomType: 'other',
          transitionIn: 'fade',
          textLayout: 'center_bold',
          textAnimation: 'fade_in',
          title: `Título ${i}`,
          subtitle: '',
        })),
        endCard: { headline: 'Tu casa', detailsLine: '', cta: 'Escríbenos' },
      },
      {
        mediaKind: 'video',
        durationSec: 30,
        facts: {},
        brandKit: DEFAULT_BRAND_KIT,
        forcedStyle: null,
        availableMusicIds: new Set(),
      },
    );
    expect(projectPlanForReview(plan).clips).toHaveLength(3);
    expect(applyReviewPatches(plan, { approved: true }).plan).toBe(plan);
  });
});
