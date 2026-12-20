import type { AiPhotoPlan, AiVideoPlan } from '@reels/core';
import { KEN_BURNS, STYLES } from '@reels/core';
import type { PlanRequest, PlanResponse, Planner } from './planner.js';

/**
 * Planner determinista SIN IA para tests y E2E locales sin GEMINI_API_KEY.
 * No es un proveedor alternativo: el worker lo rechaza en producción.
 */
export function createFixturePlanner(): Planner {
  return {
    async generate(req: PlanRequest): Promise<PlanResponse> {
      const style = 'warm_minimal' as const;
      const common = {
        property: {
          propertyType: null,
          operation: null,
          price: null,
          location: null,
          areaM2: null,
          rooms: null,
          bathrooms: null,
        },
        visualHighlights: ['luz natural'],
        visualStyle: style,
        hookVariant: 'full_centered' as const,
        musicId: 'default_fallback',
        hookTitle: 'Descubre tu nuevo hogar',
        endCard: { headline: 'Tu próximo hogar', detailsLine: '', cta: 'Pide información por DM' },
      };
      const titles = [
        'Salón luminoso',
        'Cocina equipada',
        'Dormitorio tranquilo',
        'Baño completo',
        'Vistas abiertas',
        'Zona exterior',
      ];
      const rooms = [
        ['salón', 'living'],
        ['cocina', 'kitchen'],
        ['dormitorio', 'bedroom'],
        ['baño', 'bathroom'],
        ['vistas', 'exterior'],
        ['exterior', 'exterior'],
      ] as const;
      if (req.media.kind === 'video') {
        const d = req.media.durationSec;
        const n = Math.max(1, Math.min(6, Math.floor((d * 0.9) / 3)));
        const len = Math.min(STYLES[style].clipDuration.max, (d * 0.9) / n);
        const plan: AiVideoPlan = {
          ...common,
          valueInventory: [
            { item: 'luz natural', atSec: Math.round(d * 0.05 * 100) / 100, hero: true },
          ],
          clips: Array.from({ length: n }, (_, i) => ({
            startSec: Math.round((d * 0.05 + (i * d * 0.9) / n) * 100) / 100,
            endSec: Math.round((d * 0.05 + (i * d * 0.9) / n + len) * 100) / 100,
            endsOnTurn: false,
            importance: i === 0 ? 'hero' : 'standard',
            room: rooms[i % rooms.length]![0],
            roomType: rooms[i % rooms.length]![1],
            transitionIn: 'fade',
            textLayout: 'lower_third_left',
            textAnimation: 'fade_in',
            title: titles[i % titles.length]!,
            subtitle: '',
          })),
        };
        return { raw: plan, model: 'fixture' };
      }
      const plan: AiPhotoPlan = {
        ...common,
        valueInventory: [{ item: 'luz natural', photoIndex: 0, hero: true }],
        clips: req.media.photos.map((_, i) => ({
          photoIndex: i,
          durationSec: 2.8,
          kenBurns: KEN_BURNS[i % KEN_BURNS.length]!,
          importance: i === 0 ? 'hero' : 'standard',
          room: rooms[i % rooms.length]![0],
          roomType: rooms[i % rooms.length]![1],
          transitionIn: 'fade',
          textLayout: 'center_bold',
          textAnimation: 'slide_up',
          title: titles[i % titles.length]!,
          subtitle: '',
        })),
      };
      return { raw: plan, model: 'fixture' };
    },
    /** Revisión sin IA: siempre aprueba (no altera el plan). */
    async review(): Promise<PlanResponse> {
      return { raw: { approved: true }, model: 'fixture' };
    },
  };
}
