import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { VisualStyleId } from '../styles';

/**
 * Catálogo musical escalable: añadir una canción es añadir una entrada aquí y soltar el .mp3 en
 * assets/music/. Las pistas que aún no están en disco se ofrecen a la IA marcadas como no descargadas
 * y nunca rompen el render: resolveMusicFile cae a otra pista del estilo o a assets/music.mp3.
 */

export const MUSIC_DIR = path.resolve(__dirname, '..', '..', 'assets', 'music');
const LEGACY_FALLBACK = path.resolve(__dirname, '..', '..', 'assets', 'music.mp3');

export interface MusicTrack {
  id: string;
  /** Relativo a assets/music/ (el fallback usa ../music.mp3). */
  filename: string;
  styles: VisualStyleId[];
  bpm: number;
  energy: 'low' | 'medium' | 'high';
  mood: string;
  bestFor: string;
}

export const DEFAULT_FALLBACK_ID = 'default_fallback';

export const MUSIC_CATALOG: MusicTrack[] = [
  // warm_minimal
  { id: 'warm_mediterranean_guitar', filename: 'warm_mediterranean_guitar.mp3', styles: ['warm_minimal'], bpm: 92, energy: 'medium', mood: 'guitarra acústica mediterránea cálida', bestFor: 'casas de costa, terrazas, pisos luminosos cerca del mar' },
  { id: 'warm_soft_piano', filename: 'warm_soft_piano.mp3', styles: ['warm_minimal'], bpm: 76, energy: 'low', mood: 'piano suave e íntimo', bestFor: 'viviendas familiares tranquilas, interiores luminosos y serenos' },
  { id: 'warm_acoustic_folk', filename: 'warm_acoustic_folk.mp3', styles: ['warm_minimal'], bpm: 100, energy: 'medium', mood: 'folk acústico optimista', bestFor: 'casas con jardín, adosados, entornos rurales o de pueblo' },
  { id: 'warm_morning_strings', filename: 'warm_morning_strings.mp3', styles: ['warm_minimal', 'editorial_luxury'], bpm: 84, energy: 'low', mood: 'cuerdas luminosas de mañana', bestFor: 'chalets rústicos, casas con bodega o chimenea, ambientes acogedores' },
  // urban_dynamic (también sirve a bold_showcase, que comparte plantilla en Remotion)
  { id: 'urban_clean_deephouse', filename: 'urban_clean_deephouse.mp3', styles: ['urban_dynamic', 'bold_showcase'], bpm: 120, energy: 'medium', mood: 'deep house urbano limpio', bestFor: 'pisos modernos, lofts, áticos urbanos' },
  { id: 'urban_modern_beat', filename: 'urban_modern_beat.mp3', styles: ['urban_dynamic', 'bold_showcase'], bpm: 110, energy: 'high', mood: 'beat moderno con pegada', bestFor: 'pisos reformados, alquileres jóvenes, centro ciudad' },
  { id: 'urban_lofi_groove', filename: 'urban_lofi_groove.mp3', styles: ['urban_dynamic'], bpm: 88, energy: 'low', mood: 'lo-fi relajado', bestFor: 'estudios, pisos pequeños con encanto, alquiler para estudiantes' },
  { id: 'urban_future_pop', filename: 'urban_future_pop.mp3', styles: ['urban_dynamic', 'bold_showcase'], bpm: 124, energy: 'high', mood: 'pop electrónico enérgico', bestFor: 'oportunidades, obra nueva, inversión' },
  // editorial_luxury
  { id: 'editorial_ambient_piano', filename: 'editorial_ambient_piano.mp3', styles: ['editorial_luxury'], bpm: 70, energy: 'low', mood: 'piano ambiental elegante', bestFor: 'villas, áticos de lujo, interiores de diseño' },
  { id: 'editorial_cinematic_strings', filename: 'editorial_cinematic_strings.mp3', styles: ['editorial_luxury'], bpm: 80, energy: 'medium', mood: 'cuerdas cinematográficas', bestFor: 'chalets con vistas, fincas, propiedades singulares' },
  { id: 'editorial_lounge_jazz', filename: 'editorial_lounge_jazz.mp3', styles: ['editorial_luxury'], bpm: 96, energy: 'medium', mood: 'lounge jazz sofisticado', bestFor: 'áticos urbanos de alto standing, residencias con piscina' },
  // fallback: la pista única que ya existe en el proyecto
  { id: DEFAULT_FALLBACK_ID, filename: '../music.mp3', styles: ['warm_minimal', 'urban_dynamic', 'editorial_luxury', 'bold_showcase'], bpm: 100, energy: 'medium', mood: 'pista genérica', bestFor: 'cualquier inmueble (solo si no hay otra disponible)' },
];

export const MUSIC_IDS = MUSIC_CATALOG.map((t) => t.id);

export function trackPath(track: MusicTrack): string {
  return path.resolve(MUSIC_DIR, track.filename);
}

export function isTrackAvailable(track: MusicTrack): boolean {
  return existsSync(trackPath(track));
}

/** Pistas del estilo, con las que existen en disco primero; el fallback genérico siempre al final. */
export function tracksForStyle(style: VisualStyleId): MusicTrack[] {
  const tracks = MUSIC_CATALOG.filter((t) => t.id !== DEFAULT_FALLBACK_ID && t.styles.includes(style));
  return [...tracks.filter(isTrackAvailable), ...tracks.filter((t) => !isTrackAvailable(t))];
}

/** Texto para el prompt: opciones por estilo con disponibilidad, para que la IA elija y priorice las descargadas. */
export function describeMusicForPrompt(styles: VisualStyleId[]): string {
  const lines: string[] = [];
  for (const style of styles) {
    const tracks = tracksForStyle(style);
    if (!tracks.length) continue;
    lines.push(`  Estilo "${style}":`);
    for (const t of tracks) {
      lines.push(
        `   - "${t.id}" [${isTrackAvailable(t) ? 'disponible' : 'no descargada'}] · ${t.mood} · ${t.bpm} BPM · energía ${t.energy} · ideal para: ${t.bestFor}`,
      );
    }
  }
  return lines.join('\n');
}

export interface ResolvedMusic {
  /** Ruta absoluta del archivo, o null si no hay ninguna pista (ni siquiera assets/music.mp3). */
  file: string | null;
  trackId: string | null;
  /** true si no se usó la pista elegida por la IA. */
  fellBack: boolean;
}

/**
 * Resolución segura, nunca lanza:
 * 1) la pista elegida, si existe en disco y es del estilo;
 * 2) otra pista del estilo que sí exista (al azar entre las disponibles, para variar entre reels);
 * 3) assets/music.mp3 con un aviso que dice qué archivo faltaba.
 */
export function resolveMusicFile(
  selectedMusicId: string | null | undefined,
  visualStyle: VisualStyleId,
  options: { anyStyle?: boolean } = {},
): ResolvedMusic {
  // Elección explícita del editor (fase 3): sin música, o un .mp3 de assets/music/ fuera del catálogo.
  if (selectedMusicId === NO_MUSIC_ID) return { file: null, trackId: NO_MUSIC_ID, fellBack: false };
  const loose = looseTrackFile(selectedMusicId);
  if (loose) return { file: loose, trackId: selectedMusicId!, fellBack: false };
  const chosen = MUSIC_CATALOG.find((t) => t.id === selectedMusicId);
  // En el editor la persona puede elegir una pista de otra familia (anyStyle) o la pista genérica.
  const styleOk = (t: MusicTrack) => options.anyStyle || (t.id !== DEFAULT_FALLBACK_ID && t.styles.includes(visualStyle));
  if (chosen && styleOk(chosen) && isTrackAvailable(chosen)) {
    return { file: trackPath(chosen), trackId: chosen.id, fellBack: false };
  }

  const available = tracksForStyle(visualStyle).filter(isTrackAvailable);
  const reason = !chosen
    ? selectedMusicId
      ? `"${selectedMusicId}" no está en el catálogo`
      : 'la IA no eligió pista'
    : chosen.id !== DEFAULT_FALLBACK_ID && !chosen.styles.includes(visualStyle) && isTrackAvailable(chosen)
      ? `"${chosen.id}" no es de la familia ${visualStyle}`
      : `falta assets/music/${chosen.filename}`;
  if (available.length) {
    const pick = available[Math.floor(Math.random() * available.length)];
    if (selectedMusicId && selectedMusicId !== pick.id) {
      console.warn(`[music] "${selectedMusicId}" no disponible para ${visualStyle} (${reason}); se usa "${pick.id}".`);
    }
    return { file: trackPath(pick), trackId: pick.id, fellBack: selectedMusicId !== pick.id };
  }

  if (existsSync(LEGACY_FALLBACK)) {
    console.warn(`[music] Sin pistas descargadas para ${visualStyle} (${reason}); se usa assets/music.mp3.`);
    return { file: LEGACY_FALLBACK, trackId: DEFAULT_FALLBACK_ID, fellBack: true };
  }
  console.warn(`[music] No hay ninguna pista disponible (${reason}; tampoco existe assets/music.mp3): el reel saldrá sin música.`);
  return { file: null, trackId: null, fellBack: true };
}

export const NO_MUSIC_ID = 'none';
const LOOSE_PREFIX = 'file:';

/** "file:<nombre>.mp3": un .mp3 de assets/music/ que no está en el catálogo (solo el nombre, sin rutas). */
function looseTrackFile(id: string | null | undefined): string | null {
  if (!id?.startsWith(LOOSE_PREFIX)) return null;
  const name = id.slice(LOOSE_PREFIX.length);
  if (!/^[\w .()-]+\.mp3$/i.test(name) || name !== path.basename(name)) return null;
  const full = path.join(MUSIC_DIR, name);
  return existsSync(full) ? full : null;
}

export interface AvailableTrack {
  id: string;
  label: string;
  styles: string[];
  mood: string;
  bpm: number | null;
}

/** Pistas que se pueden elegir en el editor: las del catálogo en disco, la genérica y los .mp3 sueltos. */
export function availableTracks(): AvailableTrack[] {
  const list: AvailableTrack[] = MUSIC_CATALOG.filter((t) => isTrackAvailable(t)).map((t) => ({
    id: t.id,
    label: t.id === DEFAULT_FALLBACK_ID ? 'Pista genérica (music.mp3)' : t.id.replace(/_/g, ' '),
    styles: t.id === DEFAULT_FALLBACK_ID ? [] : t.styles,
    mood: t.mood,
    bpm: t.bpm,
  }));
  for (const file of uncataloguedTracks()) {
    list.push({ id: `${LOOSE_PREFIX}${file}`, label: `${file} (sin catalogar)`, styles: [], mood: '', bpm: null });
  }
  return list;
}

/** Ruta del archivo de una pista elegible (para la preescucha), o null si no es elegible. */
export function availableTrackFile(id: string): string | null {
  const loose = looseTrackFile(id);
  if (loose) return loose;
  const t = MUSIC_CATALOG.find((x) => x.id === id);
  return t && isTrackAvailable(t) ? trackPath(t) : null;
}

/** Archivos .mp3 en assets/music/ que no están en el catálogo (para avisar de canciones sin registrar). */
export function uncataloguedTracks(): string[] {
  try {
    const known = new Set(MUSIC_CATALOG.map((t) => path.basename(t.filename)));
    return readdirSync(MUSIC_DIR).filter((f) => f.toLowerCase().endsWith('.mp3') && !known.has(f));
  } catch {
    return [];
  }
}
