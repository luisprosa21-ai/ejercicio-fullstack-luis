/** Utilidades de color WCAG 2.x (fuente única: la usan core, BrandKit y Remotion). */
export const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function normalizeHex(hex: string): string {
  const h = hex.trim().toUpperCase();
  if (h.length === 4) return `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}`;
  return h;
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = normalizeHex(hex);
  return [
    Number.parseInt(h.slice(1, 3), 16),
    Number.parseInt(h.slice(3, 5), 16),
    Number.parseInt(h.slice(5, 7), 16),
  ];
}

/** Luminancia relativa WCAG. */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** Color de texto legible (casi negro o blanco) sobre un fondo dado. */
export function readableOn(background: string): '#14110F' | '#FFFFFF' {
  return contrastRatio('#14110F', background) >= contrastRatio('#FFFFFF', background)
    ? '#14110F'
    : '#FFFFFF';
}

/** Umbrales WCAG usados por el BrandKit. */
export const WCAG = { text: 4.5, graphic: 3 } as const;
