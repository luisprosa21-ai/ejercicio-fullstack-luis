/**
 * Estancias: normalización y clasificación del campo "room" del plan, compartidas por el validador de
 * clips (topes y anti-jump-cut) y la dirección de arte (nunca dos textos seguidos en la misma estancia).
 */

export function normalizeRoom(room: string | undefined): string {
  return (room ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const MAIN_ROOM = /\b(salon|comedor|living|sala de estar|estar)\b/;
const SECONDARY_ROOM = /\b(bano|banos|aseo|aseos|vestidor|vestidores|despacho|despachos|escritorio)\b/;
const BEDROOM = /\b(dormitorio|dormitorios|habitacion|habitaciones|cuarto)\b/;
const MAIN_BEDROOM = /\b(principal|suite|matrimonio|master)\b/;

/** Clave de estancia: el salón-comedor es una sola estancia aunque el modelo la nombre de varias formas. */
export function roomKey(room: string | undefined): string {
  const n = normalizeRoom(room);
  return MAIN_ROOM.test(n) ? 'salon-comedor' : n;
}

export type RoomKind = 'main' | 'secondary' | 'other';

export function roomKind(room: string | undefined): RoomKind {
  const n = normalizeRoom(room);
  if (!n) return 'other';
  if (MAIN_ROOM.test(n)) return 'main';
  return SECONDARY_ROOM.test(n) ? 'secondary' : 'other';
}

/**
 * Estancia de menor peso para el ritmo, SOLO la lista del prompt: baño o aseo, dormitorio que no sea el
 * principal, vestidor y despacho/escritorio. En warm y urban sus clips duran como mucho 2.5 s. Las demás
 * estancias "other" (bodega, sala de billar, gimnasio, cine...) son extras singulares y conservan la
 * duración del estilo.
 */
export function isMinorRoom(room: string | undefined, roomType?: string): boolean {
  if (roomType === 'bathroom') return true;
  const n = normalizeRoom(room);
  if (!n) return false;
  return SECONDARY_ROOM.test(n) || ((BEDROOM.test(n) || roomType === 'bedroom') && !MAIN_BEDROOM.test(n));
}

/** Tipo de estancia que devuelve la IA en cada clip ("room_type"). */
export const ROOM_TYPES = ['living', 'kitchen', 'bedroom', 'bathroom', 'exterior', 'other'] as const;
export type RoomType = (typeof ROOM_TYPES)[number];

export function isRoomType(value: unknown): value is RoomType {
  return typeof value === 'string' && (ROOM_TYPES as readonly string[]).includes(value);
}

const KITCHEN = /\b(cocina|office)\b/;
const BATHROOM = /\b(bano|banos|aseo|aseos)\b/;
const EXTERIOR = /\b(terraza|piscina|jardin|fachada|balcon|exterior|vistas|patio|porche|solarium|azotea|barbacoa|entrada)\b/;

/**
 * Tipo de estancia del clip: el "room_type" de la IA si es válido; si no (planes antiguos, modo demo
 * u OpenAI sin el campo), se deduce del nombre libre "room". null si no hay ninguno de los dos.
 */
export function roomTypeOf(clip: { room?: string; room_type?: string }): RoomType | null {
  if (isRoomType(clip.room_type)) return clip.room_type;
  const n = normalizeRoom(clip.room);
  if (!n) return null;
  if (MAIN_ROOM.test(n)) return 'living';
  if (KITCHEN.test(n)) return 'kitchen';
  if (BATHROOM.test(n)) return 'bathroom';
  if (BEDROOM.test(n)) return 'bedroom';
  if (EXTERIOR.test(n)) return 'exterior';
  return 'other';
}

/**
 * Tope de clips en TODO el reel por tipo de estancia: salón-comedor 2; cocina y baño 1 por tipo;
 * dormitorios y "other" 1 por estancia (se distinguen por "room": un vestidor y una bodega son dos
 * extras distintos y no compiten); exterior sin tope (terraza, piscina, vistas y fachada son lo que vende).
 */
export const ROOM_TYPE_CAPS: Record<Exclude<RoomType, 'exterior' | 'bedroom' | 'other'>, number> = {
  living: 2,
  kitchen: 1,
  bathroom: 1,
};
/** Tope por estancia concreta para los tipos que se cuentan por "room" (dormitorios y "other"). */
export const PER_ROOM_CAP = 1;
/**
 * QUALITY GATE determinista: zonas de servicio o de transición que nunca van en un clip salvo que la
 * nota del cliente las pida. Se reconocen por el nombre de la estancia ("room") o del atractivo del
 * inventario; el prompt además prohíbe reetiquetarlas (llamar "terraza" a un rellano).
 */
const SERVICE_AREAS: { area: string; re: RegExp }[] = [
  { area: 'rellano', re: /\b(rellano|descansillo|portal|zaguan|escalera comunitaria|puerta de (acceso|entrada)|portero automatico|telefonillo)\b/ },
  { area: 'galeria', re: /\b(galeria|lavadero|tendedero|patio interior|patio de luces|cuarto de la colada)\b/ },
  { area: 'pasillo', re: /\b(pasillo|distribuidor|zona de paso)\b/ },
  { area: 'tecnico', re: /\b(cuarto tecnico|sala de maquinas|caldera|cuadro electrico|contador|garaje|parking|plaza de garaje|trastero)\b/ },
];

/**
 * Zonas que, aunque estén en la lista de servicio, pueden tener valor comercial (galería acristalada,
 * patio interior ajardinado): se conservan cuando la IA las marca como "hero".
 */
const HERO_EXCEPTIONS = /\b(galeria acristalada|patio interior)\b/;

export function heroServiceException(text: string | undefined, hero: boolean): boolean {
  return hero && HERO_EXCEPTIONS.test(normalizeRoom(text));
}

/** Zona de servicio a la que corresponde un texto, o null. */
export function serviceAreaOf(text: string | undefined): string | null {
  const n = normalizeRoom(text);
  if (!n) return null;
  return SERVICE_AREAS.find(({ re }) => re.test(n))?.area ?? null;
}

/** La nota del cliente pide expresamente esa zona (p. ej. "con plaza de garaje y trastero"). */
export function briefingAllows(text: string | undefined, briefing: string | undefined): boolean {
  if (!briefing) return false;
  const n = normalizeRoom(text);
  const b = normalizeRoom(briefing);
  const hit = SERVICE_AREAS.find(({ re }) => re.test(n));
  return Boolean(hit && hit.re.test(b));
}

/** Peso máximo de la estancia principal en el metraje total. */
export const MAIN_ROOM_MAX_SHARE = 0.3;
