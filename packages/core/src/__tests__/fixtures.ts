import type { AiPhotoPlan, AiVideoPlan } from '../schemas/reel-plan.js';

export const NOTE =
  'Se vende piso de 3 habitaciones y 2 baños, 95 m2, en Valencia. Precio 245.000 €. Terraza con vistas.';

export function videoAiPlan(overrides: Partial<AiVideoPlan> = {}): AiVideoPlan {
  const clip = (
    startSec: number,
    endSec: number,
    room: string,
    roomType: AiVideoPlan['clips'][number]['roomType'],
    title: string,
    importance: 'hero' | 'standard' = 'standard',
  ): AiVideoPlan['clips'][number] => ({
    startSec,
    endSec,
    continuousShot: true,
    endsOnTurn: false,
    importance,
    room,
    roomType,
    transitionIn: 'fade',
    textLayout: 'center_bold',
    textAnimation: 'fade_in',
    title,
    subtitle: '',
  });
  return {
    property: {
      propertyType: 'piso',
      operation: 'venta',
      price: 245000,
      location: 'Valencia',
      areaM2: 95,
      rooms: 3,
      bathrooms: 2,
    },
    visualHighlights: ['terraza con vistas', 'cocina abierta'],
    valueInventory: [
      { item: 'terraza con vistas', atSec: 40, hero: true },
      { item: 'cocina abierta', atSec: 12, hero: false },
    ],
    visualStyle: 'warm_minimal',
    hookVariant: 'full_centered',
    musicId: 'warm_soft_piano',
    hookTitle: 'Luz natural todo el día',
    clips: [
      clip(2, 5, 'salón', 'living', 'Salón luminoso', 'hero'),
      clip(10, 13, 'cocina', 'kitchen', 'Cocina abierta'),
      clip(18, 21, 'dormitorio principal', 'bedroom', 'Dormitorio en suite'),
      clip(25, 28, 'baño', 'bathroom', 'Baño reformado'),
      clip(30, 33, 'pasillo', 'other', 'Pasillo amplio'),
    ],
    endCard: { headline: 'Tu casa en Valencia', detailsLine: 'sin dato', cta: 'Escríbenos' },
    ...overrides,
  };
}

export function photoAiPlan(overrides: Partial<AiPhotoPlan> = {}): AiPhotoPlan {
  const clip = (photoIndex: number, title: string): AiPhotoPlan['clips'][number] => ({
    photoIndex,
    durationSec: 3,
    kenBurns: 'zoom_in',
    importance: 'standard',
    room: `estancia ${photoIndex}`,
    roomType: 'other',
    transitionIn: 'fade',
    textLayout: 'lower_third_left',
    textAnimation: 'fade_in',
    title,
    subtitle: '',
  });
  return {
    property: {
      propertyType: 'ático',
      operation: 'venta',
      price: null,
      location: null,
      areaM2: null,
      rooms: null,
      bathrooms: null,
    },
    visualHighlights: [],
    valueInventory: [{ item: 'terraza panorámica', photoIndex: 4, hero: true }],
    visualStyle: 'editorial_luxury',
    hookVariant: 'clean_reveal_side',
    musicId: 'editorial_ambient_piano',
    hookTitle: 'Vivir en las alturas',
    clips: [
      clip(0, 'Entrada'),
      clip(1, 'Salón'),
      clip(1, 'Salón otra vez'),
      clip(2, 'Cocina'),
      clip(9, 'No existe'),
    ],
    endCard: { headline: 'Ático único', detailsLine: '', cta: 'Llámanos' },
    ...overrides,
  };
}
