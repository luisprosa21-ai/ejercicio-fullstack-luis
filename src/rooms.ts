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
const SECONDARY_ROOM = /\b(bano|banos|aseo|aseos|vestidor|vestidores|despacho|despachos)\b/;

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

/** Topes globales de clips por estancia. */
export const ROOM_CAPS = { secondary: 1, main: 2 } as const;
/** Peso máximo de la estancia principal en el metraje total. */
export const MAIN_ROOM_MAX_SHARE = 0.3;
