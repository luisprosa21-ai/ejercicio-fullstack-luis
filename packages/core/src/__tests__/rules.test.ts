import { describe, expect, it } from 'vitest';
import { applyArtDirection } from '../rules/art-direction.js';
import {
  buildDetailsLine,
  cleanLabel,
  dedupeSubtitle,
  figureMismatches,
  mentionsPrice,
} from '../rules/copy.js';
import { resolveHookVariant } from '../rules/normalize-plan.js';
import { sanitizePhotoClips } from '../rules/photo-clips.js';
import { isRejectedServiceArea } from '../rules/service-areas.js';
import { limitWords } from '../rules/text.js';
import { sanitizeVideoClips, type VideoClipDraft } from '../rules/video-clips.js';
import type { PlanPhotoClip, PlanVideoClip } from '../schemas/reel-plan.js';
import { STYLES } from '../styles.js';
import { MAX_CLIPS, MAX_TOTAL_SEC } from '../timeline.js';

const facts = { rooms: 3, bathrooms: 2, areaM2: 95, price: 245000, operation: 'venta' as const };

describe('copy', () => {
  it('limitWords no deja preposiciones colgando', () => {
    expect(limitWords('Cocina abierta con isla de mármol', 3)).toBe('Cocina abierta');
  });
  it('rechaza precio, clichés, cifras falsas y atributos sin evidencia', () => {
    const ctx = { facts, evidence: 'terraza' };
    expect(cleanLabel('Solo 245.000 €', 5, ctx).reason).toMatch(/precio/);
    expect(cleanLabel('Oportunidad única', 5, ctx).reason).toMatch(/cliché/);
    expect(cleanLabel('4 habitaciones dobles', 5, ctx).reason).toMatch(/cifra/);
    expect(cleanLabel('Con garaje propio', 5, ctx).reason).toMatch(/garaje/);
    expect(cleanLabel('Terraza soleada', 5, ctx)).toEqual({
      text: 'Terraza soleada',
      reason: null,
    });
  });
  it('detecta la cifra exacta del precio sin € ni k/mil', () => {
    expect(mentionsPrice('Desde 350.000', 350000)).toBe(true);
    expect(mentionsPrice('Solo 350000', 350000)).toBe(true);
    expect(mentionsPrice('350.000.', 350000)).toBe(true);
    expect(mentionsPrice('Desde 350.000', undefined)).toBe(false);
    expect(mentionsPrice('Desde 349.000', 350000)).toBe(false);
  });
  it('no confunde superficie ni estancias con el precio', () => {
    expect(mentionsPrice('120 m² de luz', 120000)).toBe(false);
    expect(mentionsPrice('120000 m2 de parcela', 120000)).toBe(false);
    expect(mentionsPrice('3 habitaciones dobles', 3000)).toBe(false);
    const ctx = { facts: { ...facts, areaM2: 120 }, evidence: '' };
    expect(cleanLabel('120 m² de luz', 5, ctx)).toEqual({ text: '120 m² de luz', reason: null });
    expect(cleanLabel('Desde 245.000', 5, ctx).reason).toMatch(/precio/);
  });
  it('figureMismatches acepta cifras correctas', () => {
    expect(figureMismatches('3 habitaciones y 95 m2', facts)).toEqual([]);
  });
  it('dedupeSubtitle elimina repeticiones', () => {
    expect(dedupeSubtitle('Cocina luminosa', 'luminosa cocina')).toBe('');
    expect(dedupeSubtitle('Cocina luminosa', 'con isla')).toBe('con isla');
  });
  it('buildDetailsLine respeta showPrice y omite nulos', () => {
    expect(buildDetailsLine(facts, true)).toBe('3 hab · 2 baños · 95 m² · 245.000 €');
    expect(buildDetailsLine(facts, false)).toBe('3 hab · 2 baños · 95 m²');
    expect(buildDetailsLine({ price: 1200, operation: 'alquiler' }, true)).toBe('1.200 €/mes');
    expect(buildDetailsLine({}, true)).toBe('');
  });
});

describe('Quality Gate de zonas de servicio', () => {
  it('rechaza pasillos salvo que la nota los mencione', () => {
    expect(isRejectedServiceArea('Pasillo', false, '')).toBe(true);
    expect(isRejectedServiceArea('Pasillo', false, 'amplio pasillo distribuidor')).toBe(false);
  });
  it('excepción hero para galería acristalada', () => {
    expect(isRejectedServiceArea('Galería acristalada', true, '')).toBe(false);
    expect(isRejectedServiceArea('Galería acristalada', false, '')).toBe(true);
  });
});

function vclip(
  p: Partial<VideoClipDraft> & Pick<VideoClipDraft, 'startSec' | 'endSec'>,
): VideoClipDraft {
  return {
    kind: 'video',
    importance: 'standard',
    room: 'salón',
    roomType: 'living',
    transitionIn: 'fade',
    textLayout: 'center_bold',
    textAnimation: 'fade_in',
    title: 't',
    subtitle: '',
    endsOnTurn: false,
    ...p,
  };
}

describe('sanitizeVideoClips', () => {
  const style = STYLES.warm_minimal;
  it('acota duración por estilo, invierte rangos y descarta la cola', () => {
    const { clips } = sanitizeVideoClips(
      [
        vclip({ startSec: 10, endSec: 2 }),
        vclip({ startSec: 20, endSec: 29, room: 'cocina', roomType: 'kitchen' }),
        vclip({ startSec: 59.5, endSec: 60, room: 'baño', roomType: 'bathroom' }),
        vclip({ startSec: 40, endSec: 43, room: 'dormitorio', roomType: 'bedroom' }),
      ],
      { durationSec: 60, style, inventory: [] },
    );
    expect(clips[0]).toMatchObject({ startSec: 2, endSec: 5 });
    expect(clips[1]!.endSec - clips[1]!.startSec).toBeLessThanOrEqual(2.5);
    expect(clips.every((c) => c.startSec < 59.25)).toBe(true);
  });
  it('recorta 0,4 s si el plano termina en giro', () => {
    const { clips } = sanitizeVideoClips(
      [
        vclip({ startSec: 0, endSec: 3 }),
        vclip({
          startSec: 10,
          endSec: 12.5,
          room: 'cocina',
          roomType: 'kitchen',
          endsOnTurn: true,
        }),
        vclip({ startSec: 20, endSec: 22, room: 'baño', roomType: 'bathroom' }),
      ],
      { durationSec: 30, style, inventory: [] },
    );
    expect(clips[1]!.endSec).toBe(12.1);
  });
  it('aplica topes por estancia (1 cocina) y rescata atractivos hero', () => {
    const { clips, warnings } = sanitizeVideoClips(
      [
        vclip({ startSec: 0, endSec: 3 }),
        vclip({ startSec: 10, endSec: 12, room: 'cocina', roomType: 'kitchen' }),
        vclip({ startSec: 30, endSec: 32, room: 'cocina office', roomType: 'kitchen' }),
        vclip({ startSec: 40, endSec: 42, room: 'baño', roomType: 'bathroom' }),
      ],
      {
        durationSec: 80,
        style,
        inventory: [{ item: 'terraza con vistas', atSec: 60, hero: true }],
      },
    );
    expect(clips.filter((c) => c.roomType === 'kitchen')).toHaveLength(1);
    expect(clips.some((c) => c.title === 'terraza con vistas' && c.importance === 'hero')).toBe(
      true,
    );
    expect(warnings.some((w) => w.includes('rescatado'))).toBe(true);
  });
  it('respeta MAX_CLIPS y la duración total', () => {
    const drafts = Array.from({ length: 20 }, (_, i) =>
      vclip({ startSec: i * 5, endSec: i * 5 + 3.5, room: `estancia ${i}`, roomType: 'exterior' }),
    );
    const { clips } = sanitizeVideoClips(drafts, {
      durationSec: 120,
      style: STYLES.editorial_luxury,
      inventory: [],
    });
    expect(clips.length).toBeLessThanOrEqual(MAX_CLIPS);
    expect(clips.reduce((a, c) => a + c.endSec - c.startSec, 0)).toBeLessThanOrEqual(
      MAX_TOTAL_SEC + 1e-6,
    );
  });
  it('resuelve solapes contra cualquier clip previo, no solo el anterior', () => {
    const { clips, warnings } = sanitizeVideoClips(
      [
        vclip({
          startSec: 2,
          endSec: 5,
          room: 'fachada',
          roomType: 'exterior',
          importance: 'hero',
        }),
        vclip({ startSec: 10, endSec: 12.5, room: 'cocina', roomType: 'kitchen' }),
        vclip({ startSec: 20, endSec: 22.5, room: 'dormitorio', roomType: 'bedroom' }),
        // Repite el tramo del hook (clip 1 ↔ clip 4): no adyacente.
        vclip({ startSec: 2.2, endSec: 4.7, room: 'jardín', roomType: 'exterior' }),
        // Solapa parcialmente con la cocina (no adyacente): se recorta el inicio.
        vclip({ startSec: 12, endSec: 15, room: 'patio', roomType: 'exterior' }),
      ],
      { durationSec: 40, style, inventory: [] },
    );
    expect(clips.some((c) => c.room === 'jardín')).toBe(false);
    expect(warnings.some((w) => w.includes('tramo ya usado'))).toBe(true);
    expect(clips.find((c) => c.room === 'patio')).toMatchObject({ startSec: 12.2 });
    for (const [i, a] of clips.entries()) {
      for (const b of clips.slice(i + 1)) {
        const overlap = Math.min(a.endSec, b.endSec) - Math.max(a.startSec, b.startSec);
        expect(overlap).toBeLessThanOrEqual(0.3 + 1e-9);
      }
    }
  });
  it('cae a reparto uniforme si el plan es insuficiente', () => {
    const { clips } = sanitizeVideoClips([], { durationSec: 30, style, inventory: [] });
    expect(clips.length).toBeGreaterThanOrEqual(3);
    expect(clips.every((c) => c.endSec <= 30)).toBe(true);
  });
});

describe('sanitizePhotoClips', () => {
  const p = (
    photoIndex: number,
    kenBurns: PlanPhotoClip['kenBurns'] = 'zoom_in',
  ): PlanPhotoClip => ({
    kind: 'photo',
    photoIndex,
    durationSec: 9,
    kenBurns,
    importance: 'standard',
    room: 'r',
    roomType: 'other',
    transitionIn: 'fade',
    textLayout: 'center_bold',
    textAnimation: 'fade_in',
    title: '',
    subtitle: '',
  });
  it('descarta índices inválidos y repetidos, acota duraciones y alterna Ken Burns', () => {
    const { clips } = sanitizePhotoClips([p(0), p(1), p(1), p(7)], {
      photoCount: 5,
      style: STYLES.urban_dynamic,
      inventory: [{ item: 'vistas', photoIndex: 3, hero: true }],
    });
    expect(clips.map((c) => c.photoIndex)).toEqual([0, 1, 3]);
    expect(clips.every((c) => c.durationSec <= 2.8)).toBe(true);
    expect(clips[0]!.kenBurns).not.toBe(clips[1]!.kenBurns);
  });
});

describe('applyArtDirection', () => {
  const clips: PlanVideoClip[] = Array.from({ length: 8 }, (_, i) => ({
    kind: 'video',
    startSec: i * 4,
    endSec: i * 4 + 2.5,
    importance: i === 3 ? 'hero' : 'standard',
    room: `r${i}`,
    roomType: 'other',
    transitionIn: 'slide',
    textLayout: 'top_badge',
    textAnimation: 'slide_up',
    title: 'x',
    subtitle: '',
  }));
  it('urban_dynamic: máx. 2 slides, nunca seguidas, hook en corte', () => {
    const { clips: out } = applyArtDirection(clips, STYLES.urban_dynamic);
    expect(out[0]!.transitionIn).toBe('cut');
    expect(out.filter((c) => c.transitionIn !== 'cut')).toHaveLength(2);
    out.forEach((c, i) => {
      if (i > 0 && c.transitionIn !== 'cut') expect(out[i - 1]!.transitionIn).toBe('cut');
    });
  });
  it('garantiza planos limpios, sin tres layouts iguales y conserva textos', () => {
    const { clips: out } = applyArtDirection(clips, STYLES.urban_dynamic);
    const clean = out.filter((c) => c.textLayout === 'clean_no_text');
    expect(clean.length).toBe(2);
    expect(clean.every((c) => c.title === 'x')).toBe(true);
    for (let i = 2; i < out.length; i++) {
      expect(
        new Set([out[i]!.textLayout, out[i - 1]!.textLayout, out[i - 2]!.textLayout]).size,
      ).toBeGreaterThan(1);
    }
  });
  it('warm_minimal fuerza lower_third_left en el hook y sustituye transiciones no permitidas', () => {
    const { clips: out } = applyArtDirection(clips, STYLES.warm_minimal);
    expect(out[0]!.textLayout).toBe('lower_third_left');
    expect(out.slice(1).every((c) => c.transitionIn === 'fade')).toBe(true);
  });
});

describe('resolveHookVariant', () => {
  const hook = (startSec: number, endSec: number) => ({ ...vclip({ startSec, endSec }) });
  it('quick_flash con hook < 2,4 s cae a full_centered', () => {
    expect(resolveHookVariant('quick_flash', hook(0, 2))).toBe('full_centered');
    expect(resolveHookVariant('quick_flash', undefined)).toBe('full_centered');
  });
  it('quick_flash con hook ≥ 2,4 s se respeta y el resto de variantes no cambia', () => {
    expect(resolveHookVariant('quick_flash', hook(1, 3.4))).toBe('quick_flash');
    expect(resolveHookVariant('clean_reveal_side', hook(0, 1.6))).toBe('clean_reveal_side');
  });
});
