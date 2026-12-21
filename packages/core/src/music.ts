import type { StyleId } from './vocab.js';

export interface MusicTrack {
  id: string;
  file: string;
  styles: readonly StyleId[];
  description: string;
  bpm: number;
}

/**
 * Catálogo musical. `file` es relativo a MUSIC_DIR; el worker comprueba
 * disponibilidad real en disco y cae a `default_fallback` si falta.
 */
export const MUSIC_CATALOG: readonly MusicTrack[] = [
  {
    id: 'warm_mediterranean_guitar',
    file: 'warm_mediterranean_guitar.mp3',
    styles: ['warm_minimal'],
    description: 'Guitarra mediterránea cálida',
    bpm: 96,
  },
  {
    id: 'warm_soft_piano',
    file: 'warm_soft_piano.mp3',
    styles: ['warm_minimal'],
    description: 'Piano suave y luminoso',
    bpm: 84,
  },
  {
    id: 'warm_acoustic_folk',
    file: 'warm_acoustic_folk.mp3',
    styles: ['warm_minimal'],
    description: 'Folk acústico familiar',
    bpm: 100,
  },
  {
    id: 'warm_morning_strings',
    file: 'warm_morning_strings.mp3',
    styles: ['warm_minimal', 'editorial_luxury'],
    description: 'Cuerdas de mañana',
    bpm: 90,
  },
  {
    id: 'urban_clean_deephouse',
    file: 'urban_clean_deephouse.mp3',
    styles: ['urban_dynamic', 'bold_showcase'],
    description: 'Deep house limpio',
    bpm: 120,
  },
  {
    id: 'urban_modern_beat',
    file: 'urban_modern_beat.mp3',
    styles: ['urban_dynamic', 'bold_showcase'],
    description: 'Beat moderno',
    bpm: 110,
  },
  {
    id: 'urban_lofi_groove',
    file: 'urban_lofi_groove.mp3',
    styles: ['urban_dynamic'],
    description: 'Lo-fi groove',
    bpm: 88,
  },
  {
    id: 'urban_future_pop',
    file: 'urban_future_pop.mp3',
    styles: ['urban_dynamic', 'bold_showcase'],
    description: 'Future pop enérgico',
    bpm: 124,
  },
  {
    id: 'editorial_ambient_piano',
    file: 'editorial_ambient_piano.mp3',
    styles: ['editorial_luxury'],
    description: 'Piano ambiental',
    bpm: 72,
  },
  {
    id: 'editorial_cinematic_strings',
    file: 'editorial_cinematic_strings.mp3',
    styles: ['editorial_luxury'],
    description: 'Cuerdas cinematográficas',
    bpm: 80,
  },
  {
    id: 'editorial_lounge_jazz',
    file: 'editorial_lounge_jazz.mp3',
    styles: ['editorial_luxury'],
    description: 'Lounge jazz',
    bpm: 92,
  },
  {
    id: 'default_fallback',
    file: '../music.mp3',
    styles: ['editorial_luxury', 'urban_dynamic', 'warm_minimal', 'bold_showcase'],
    description: 'Pista neutra por defecto',
    bpm: 100,
  },
];

export const MUSIC_IDS = MUSIC_CATALOG.map((t) => t.id) as [string, ...string[]];
export const DEFAULT_MUSIC_ID = 'default_fallback';

export function findTrack(id: string): MusicTrack | undefined {
  return MUSIC_CATALOG.find((t) => t.id === id);
}

export function tracksForStyle(style: StyleId | null): MusicTrack[] {
  return MUSIC_CATALOG.filter((t) => style === null || t.styles.includes(style));
}
