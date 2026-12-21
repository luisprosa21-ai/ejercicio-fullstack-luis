import { describe, expect, it } from 'vitest';
import { DEFAULT_BRAND_KIT } from '../schemas/brand-kit.js';
import { normalizePlan } from '../rules/normalize-plan.js';
import { applyReviewPatches, projectPlanForReview } from '../rules/review.js';
import { reelPlanSchema, type PlanVideoClip, type ReelPlan } from '../schemas/reel-plan.js';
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

/** Plan cuyo hook (patio) no es `hero`; `heroes` marca otros clips como `hero`. */
function weakHookPlan(heroes: number[] = [3], over: Partial<ReelPlan> = {}): ReelPlan {
  const plan = basePlan(over);
  return {
    ...plan,
    clips: plan.clips.map((c, i) => ({
      ...c,
      importance: heroes.includes(i) ? 'hero' : 'standard',
    })),
  };
}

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

  it('reorder al hook (actual no hero → nuevo hero): corte, hookTitle, tope de 4 s y título del antiguo hook', () => {
    const plan = weakHookPlan();
    plan.clips[3] = { ...(plan.clips[3] as PlanVideoClip), endSec: 35 };
    const out = applyReviewPatches(plan, review([{ op: 'reorder', order: [3, 0, 1, 2, 4] }]));
    const [hook, oldHook] = out.plan.clips;
    expect(hook!.room).toBe('piscina');
    expect(hook!.transitionIn).toBe('cut');
    expect(hook).toMatchObject({ startSec: 30, endSec: 34 });
    expect(out.plan.hookTitle).toBe('Piscina privada soleada');
    expect(oldHook!.room).toBe('patio');
    expect(oldHook!.title).toBe('Patio al sol');
    expect(out.applied).toContain('revisión: nuevo orden 3,0,1,2,4');
    expect(out.applied.some((a) => a.includes('hook recortado a 4 s'))).toBe(true);
  });

  it('reorder que intenta sustituir un hook que ya es hero se descarta entero', () => {
    const plan = basePlan();
    const out = applyReviewPatches(plan, review([{ op: 'reorder', order: [3, 0, 1, 2, 4] }]));
    expect(out.plan.clips.map((c) => c.room)).toEqual(plan.clips.map((c) => c.room));
    expect(out.plan.hookTitle).toBe('Patio al sol');
    expect(out.applied).toEqual([]);
    expect(out.warnings[0]).toMatch(/reorder descartado.*hook actual ya es hero/);
  });

  it('reorder que pone de hook un clip que no es hero se descarta', () => {
    const out = applyReviewPatches(
      weakHookPlan(),
      review([{ op: 'reorder', order: [1, 0, 2, 3, 4] }]),
    );
    expect(out.plan.clips[0]!.room).toBe('patio');
    expect(out.warnings[0]).toMatch(/reorder descartado.*clip 1\) no es hero/);
  });

  it('con un hook hero, un reorder que no toca la posición 0 se aplica', () => {
    const out = applyReviewPatches(basePlan(), review([{ op: 'reorder', order: [0, 3, 1, 2, 4] }]));
    expect(out.plan.clips.map((c) => c.room)).toEqual([
      'patio',
      'piscina',
      'garaje',
      'jardín',
      'porche',
    ]);
    expect(out.plan.hookTitle).toBe('Patio al sol');
    expect(out.applied).toEqual(['revisión: nuevo orden 0,3,1,2,4']);
  });

  it('reorder que pone de hook un plano hero sin texto y sin editCopy se descarta', () => {
    const out = applyReviewPatches(
      weakHookPlan([2]),
      review([{ op: 'reorder', order: [2, 0, 1, 3, 4] }]),
    );
    expect(out.plan.clips[0]!.room).toBe('patio');
    expect(out.plan.hookTitle).toBe('Patio al sol');
    expect(out.warnings[0]).toMatch(/reorder descartado.*no tiene rótulo/);
  });

  it('con un editCopy válido el plano limpio puede ser hook y deja de ser clean_no_text', () => {
    const out = applyReviewPatches(
      weakHookPlan([2]),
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
      weakHookPlan([4], { hookVariant: 'quick_flash' }),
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
      review([{ op: 'editCopy', index: 1, title: 'Garaje para dos coches' }]),
    );
    expect(reelPlanSchema.safeParse(out.plan).success).toBe(true);
    expect(out.plan.warnings).toContain('revisión: copy del clip 1 → "Garaje para dos coches"');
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
    expect(json.properties.patches.items.properties.op.enum).toEqual(['reorder', 'editCopy']);
    expect(JSON.stringify(json)).not.toMatch(/trim|maxDurationSec/);
  });
  it('trim ya no existe: ni como operación ni como campo', () => {
    const parse = (p: object) => reviewResultSchema.safeParse({ approved: false, patches: [p] });
    expect(parse({ op: 'trim', index: 1, maxDurationSec: 2 }).success).toBe(false);
    expect(parse({ op: 'editCopy', index: 1, title: 'x', maxDurationSec: 2 }).success).toBe(false);
  });
  it('rechaza más de 3 parches u operaciones desconocidas', () => {
    expect(
      reviewResultSchema.safeParse({ approved: true, patches: [{ op: 'delete' }] }).success,
    ).toBe(false);
    const four = Array.from({ length: 4 }, () => ({ op: 'editCopy', index: 0, title: 'x' }));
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
