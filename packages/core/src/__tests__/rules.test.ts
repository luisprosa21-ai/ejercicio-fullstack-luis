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
import { limitWords, truncate } from '../rules/text.js';
import { sanitizeVideoClips, type VideoClipDraft } from '../rules/video-clips.js';
import type { PlanPhotoClip, PlanVideoClip } from '../schemas/reel-plan.js';
import { STYLES } from '../styles.js';
import { MAX_CLIPS, MAX_TOTAL_SEC } from '../timeline.js';

const facts = { rooms: 3, bathrooms: 2, areaM2: 95, price: 245000, operation: 'venta' as const };

describe('copy', () => {
  it('truncate corta por palabra completa y sin preposiciones colgando', () => {
    expect(truncate('Piscina privada rodeada de amplio solárium pavimentado', 40)).toBe(
      'Piscina privada rodeada de amplio',
    );
    expect(truncate('Porche cubierto con toldo para comedor exterior', 40)).toBe(
      'Porche cubierto con toldo para comedor',
    );
    // "… barbacoa de obra" ocuparía 41: no deja "de" colgando.
    expect(truncate('Gran parcela soleada con barbacoa de obra y vegetación', 40)).toBe(
      'Gran parcela soleada con barbacoa',
    );
    expect(truncate('Cocina abierta', 14)).toBe('Cocina abierta');
    expect(truncate('Cocina abierta, luminosa', 15)).toBe('Cocina abierta');
    expect(truncate('Supercalifragilístico', 10)).toBe('Supercalif');
    for (const max of [10, 20, 40, 60]) {
      const out = truncate(
        'Salón comedor con chimenea de leña y salida a terraza acristalada',
        max,
      );
      expect(out.length).toBeLessThanOrEqual(max);
      expect(
        'Salón comedor con chimenea de leña y salida a terraza acristalada'.split(' '),
      ).toEqual(expect.arrayContaining(out.split(' ')));
    }
  });

  it('limitWords no deja preposiciones colgando', () => {
    expect(limitWords('Cocina abierta con isla de mármol', 3)).toBe('Cocina abierta');
  });
  it('un corte no deja números ni conjunciones sueltos (y vacía si no queda sentido)', () => {
    // Caso real de Vilanova: subtitle de 4 palabras.
    expect(limitWords('85 m² y 2 habitaciones', 4)).toBe('85 m²');
    expect(limitWords('Garaje para 2 coches', 3)).toBe('Garaje');
    expect(limitWords('Jardín de 1.200 m² privado', 3)).toBe('Jardín');
    expect(limitWords('2 y 3 dormitorios', 2)).toBe('');
    expect(truncate('Terraza de 40 m² con vistas', 13)).toBe('Terraza');
    // Sin corte, una cifra final con sentido se conserva.
    expect(limitWords('Dormitorios: 2', 4)).toBe('Dormitorios: 2');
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
  it('figureMismatches acepta cifras parciales coherentes', () => {
    const house = { areaM2: 110, bathrooms: 2, rooms: 4 };
    expect(figureMismatches('Terraza de 25 m²', house)).toEqual([]);
    expect(figureMismatches('Suite con un baño', house)).toEqual([]);
    expect(figureMismatches('Terraza de 140 m²', house)).toEqual(['140 m²']);
    expect(figureMismatches('Casa de 90 m²', house)).toEqual(['90 m²']);
    expect(figureMismatches('2 baños y 3 habitaciones', house)).toEqual(['3 habitaciones']);
  });
  it('acepta cifras parciales o de parcela que constan literalmente en la nota', () => {
    const note = 'Casa en Creixell. 342 m² en una parcela de 611 m², con 4 habitaciones.';
    expect(figureMismatches('Parcela de 611 m²', { areaM2: 342 }, note)).toEqual([]);
    expect(figureMismatches('Parcela de 611 m²', {}, note)).toEqual([]);
    expect(figureMismatches('Parcela de 611 m²', { areaM2: 342 })).toEqual(['611 m²']);
    expect(figureMismatches('Parcela de 700 m²', { areaM2: 342 }, note)).toEqual(['700 m²']);
    expect(figureMismatches('611 habitaciones', { rooms: 4 }, note)).toEqual(['611 habitaciones']);
    const ctx = { facts: { areaM2: 342 }, evidence: note, note };
    expect(cleanLabel('Parcela de 611 m²', 5, ctx).reason).toBeNull();
  });
  it('isPortalCliche solo veta spam inequívoco', () => {
    const ctx = { facts, evidence: '' };
    expect(cleanLabel('Llame ya', 5, ctx).reason).toMatch(/cliché/);
    expect(cleanLabel('No te lo pierdas', 5, ctx).reason).toMatch(/cliché/);
    expect(cleanLabel('Vistas inmejorables', 5, ctx).reason).toBeNull();
    expect(cleanLabel('Cocina a estrenar', 5, ctx).reason).toBeNull();
  });
  it('acepta sinónimos de garaje presentes en la evidencia', () => {
    const ctx = { facts, evidence: 'garaje privado' };
    expect(cleanLabel('Parking con portón', 5, ctx).reason).toBeNull();
    expect(cleanLabel('Aparcamiento propio', 5, ctx).reason).toBeNull();
    expect(cleanLabel('Con trastero', 5, ctx).reason).toMatch(/trastero/);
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
  it('veta solo zonas técnicas o comunes, salvo que la nota las mencione', () => {
    expect(isRejectedServiceArea('Rellano', false, '')).toBe(true);
    expect(isRejectedServiceArea('Cuarto de contadores', false, '')).toBe(true);
    expect(isRejectedServiceArea('Escalera comunitaria', false, '')).toBe(true);
    expect(isRejectedServiceArea('Rellano', false, 'rellano privado de diseño')).toBe(false);
  });
  it('deja pasar pasillos, galerías o garajes privados', () => {
    expect(isRejectedServiceArea('Pasillo', false, '')).toBe(false);
    expect(isRejectedServiceArea('Garaje privado', false, '')).toBe(false);
    expect(isRejectedServiceArea('Galería', false, '')).toBe(false);
  });
  it('nunca veta un clip que la IA marca como hero', () => {
    expect(isRejectedServiceArea('Rellano con vistas', true, '')).toBe(false);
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
  it('barandillas anchas: hook ≤ 4 s, clip ≤ 7 s, invierte rangos y descarta la cola', () => {
    const { clips } = sanitizeVideoClips(
      [
        vclip({ startSec: 10, endSec: 2 }),
        vclip({ startSec: 20, endSec: 29, room: 'cocina', roomType: 'kitchen' }),
        vclip({ startSec: 59.5, endSec: 60, room: 'baño', roomType: 'bathroom' }),
        vclip({ startSec: 40, endSec: 43, room: 'dormitorio', roomType: 'bedroom' }),
      ],
      { durationSec: 60, style, inventory: [] },
    );
    expect(clips[0]).toMatchObject({ startSec: 2, endSec: 6 });
    // 9 s de cocina: se respeta el barrido hasta el tope técnico de 7 s (sin cuota por estilo).
    expect(clips[1]).toMatchObject({ startSec: 20, endSec: 27 });
    expect(clips[2]).toMatchObject({ startSec: 40, endSec: 43 });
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
  it('aplica topes anchos por estancia (2 cocinas) y avisa de atractivos hero sin clip', () => {
    const { clips, warnings } = sanitizeVideoClips(
      [
        vclip({ startSec: 0, endSec: 3 }),
        vclip({ startSec: 10, endSec: 12, room: 'cocina', roomType: 'kitchen' }),
        vclip({ startSec: 30, endSec: 32, room: 'cocina office', roomType: 'kitchen' }),
        vclip({ startSec: 40, endSec: 42, room: 'baño', roomType: 'bathroom' }),
        vclip({ startSec: 50, endSec: 52, room: 'cocina isla', roomType: 'kitchen' }),
      ],
      {
        durationSec: 80,
        style,
        inventory: [{ item: 'terraza con vistas', atSec: 60, hero: true }],
      },
    );
    expect(clips.filter((c) => c.roomType === 'kitchen')).toHaveLength(2);
    expect(clips).toHaveLength(4);
    expect(warnings).toContain('clip "cocina isla": supera el tope de 2 para kitchen');
    expect(clips.some((c) => c.title === 'terraza con vistas')).toBe(false);
    expect(warnings).toContain('atractivo hero "terraza con vistas" (60s) sin clip en el plan');
  });
  it('no inventa metraje: un clip corto no se alarga y por debajo de 1,2 s se descarta', () => {
    const { clips, warnings } = sanitizeVideoClips(
      [
        vclip({ startSec: 0, endSec: 3 }),
        // 1,6 s: por encima del mínimo técnico, se respeta tal cual.
        vclip({ startSec: 10, endSec: 11.6, room: 'cocina', roomType: 'kitchen' }),
        // 1,0 s: por debajo del mínimo técnico, se descarta.
        vclip({ startSec: 20, endSec: 21, room: 'baño', roomType: 'bathroom' }),
        // Termina en giro: se recorta 0,4 s y no se compensa moviendo el inicio.
        vclip({
          startSec: 30,
          endSec: 32,
          room: 'dormitorio',
          roomType: 'bedroom',
          endsOnTurn: true,
        }),
      ],
      { durationSec: 40, style, inventory: [] },
    );
    expect(clips.find((c) => c.room === 'cocina')).toMatchObject({ startSec: 10, endSec: 11.6 });
    expect(clips.some((c) => c.room === 'baño')).toBe(false);
    expect(warnings.some((w) => w.includes('menos de 1.2 s'))).toBe(true);
    expect(clips.find((c) => c.room === 'dormitorio')).toMatchObject({
      startSec: 30,
      endSec: 31.6,
    });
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
  it('descarta índices inválidos y repetidos, acota duraciones y avisa del hero sin clip', () => {
    const { clips, warnings } = sanitizePhotoClips([p(0), p(1), p(1), p(2), p(7)], {
      photoCount: 5,
      style: STYLES.urban_dynamic,
      inventory: [{ item: 'vistas', photoIndex: 3, hero: true }],
    });
    expect(clips.map((c) => c.photoIndex)).toEqual([0, 1, 2]);
    // 9 s pedidos: hook al tope de 4 s y el resto al tope técnico de 7 s.
    expect(clips.map((c) => c.durationSec)).toEqual([4, 7, 7]);
    expect(warnings).toContain('foto hero 3 ("vistas") sin clip en el plan');
  });
  it('Ken Burns: permite 2 iguales seguidos y alterna zoom al tercero sin forzar paneos', () => {
    const ctx = { photoCount: 8, style: STYLES.urban_dynamic, inventory: [] };
    const zooms = sanitizePhotoClips([p(0), p(1), p(2), p(3)], ctx).clips.map((c) => c.kenBurns);
    expect(zooms).toEqual(['zoom_in', 'zoom_in', 'zoom_out', 'zoom_in']);
    const pans = sanitizePhotoClips(
      [p(0, 'pan_left'), p(1, 'pan_left'), p(2, 'pan_left'), p(3, 'zoom_out'), p(4, 'zoom_out')],
      ctx,
    ).clips.map((c) => c.kenBurns);
    expect(pans).toEqual(['pan_left', 'pan_left', 'zoom_in', 'zoom_out', 'zoom_out']);
    expect(pans).not.toContain('pan_up');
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
  it('solo fuerza el contrato: hook en corte y con texto', () => {
    const input = clips.map((c, i) =>
      i === 0 ? { ...c, textLayout: 'clean_no_text' as const } : c,
    );
    const { clips: out } = applyArtDirection(input, STYLES.urban_dynamic);
    expect(out[0]!.transitionIn).toBe('cut');
    expect(out[0]!.textLayout).not.toBe('clean_no_text');
  });
  it('respeta transiciones, layouts y planos limpios de la IA (sin cuotas ni swaps)', () => {
    const input = clips.map((c, i) => ({
      ...c,
      transitionIn: (['slide', 'wipe', 'fade'] as const)[i % 3]!,
      textLayout: i === 2 || i === 3 ? ('clean_no_text' as const) : c.textLayout,
    }));
    const { clips: out, warnings } = applyArtDirection(input, STYLES.urban_dynamic);
    expect(out.slice(1)).toEqual(input.slice(1));
    expect(out.every((c) => c.title === 'x')).toBe(true);
    expect(warnings).toEqual([]);
  });
  it('warm_minimal ya no sobrescribe el layout del hook', () => {
    const { clips: out } = applyArtDirection(clips, STYLES.warm_minimal);
    expect(out[0]!.textLayout).toBe('top_badge');
  });
  it('sustituye una transición fuera del vocabulario de Remotion', () => {
    const bad = clips.map((c, i) => (i === 1 ? { ...c, transitionIn: 'zoom' as never } : c));
    const { clips: out, warnings } = applyArtDirection(bad, STYLES.warm_minimal);
    expect(out[1]!.transitionIn).toBe(STYLES.warm_minimal.defaultTransition);
    expect(warnings.some((w) => w.includes('no soportada'))).toBe(true);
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
