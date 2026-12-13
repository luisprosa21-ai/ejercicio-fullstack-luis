import fs from 'node:fs';
import path from 'node:path';

const PROJECT_ROOT = path.resolve(__dirname, '..');
const BRAND_FILE = path.join(PROJECT_ROOT, 'brand.json');
const LOGO_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

export interface BrandConfig {
  agencyName: string;
  /** #RRGGBB */
  primaryColor: string;
  /** #RRGGBB */
  accentColor: string;
  /** Ruta absoluta verificada, o null si no hay logo utilizable. */
  logoPath: string | null;
  /** null = el CTA lo redacta la IA (comportamiento anterior). */
  ctaText: string | null;
  showPrice: boolean;
  /** Logo también como marca de agua en los clips (true) o solo en la end card (false). */
  watermark?: boolean;
  /** Colores en el formato que entiende FFmpeg (0xRRGGBB). */
  ffmpeg: { primary: string; accent: string };
  source: 'brand.json' | 'default';
  warnings: string[];
}

const DEFAULTS = {
  agencyName: '',
  primaryColor: '#1A1A1A',
  accentColor: '#FFFFFF',
  ctaText: null,
  showPrice: true,
} as const;

export function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const hex = value.trim().replace(/^#|^0x/i, '');
  if (/^[0-9a-f]{3}$/i.test(hex)) return `#${[...hex].map((c) => c + c).join('').toUpperCase()}`;
  if (/^[0-9a-f]{6}$/i.test(hex)) return `#${hex.toUpperCase()}`;
  return null;
}

/** #RRGGBB -> 0xRRGGBB (FFmpeg) */
export function toFfmpegColor(hex: string): string {
  return `0x${hex.replace('#', '').toUpperCase()}`;
}

export function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function resolveLogo(value: unknown, warnings: string[]): string | null {
  const raw = text(value, 500);
  if (!raw) return null;
  const logo = path.isAbsolute(raw) ? raw : path.resolve(PROJECT_ROOT, raw);
  if (!LOGO_EXTENSIONS.has(path.extname(logo).toLowerCase())) {
    warnings.push(`logoPath "${raw}" no es una imagen PNG/JPG/WebP: se ignora el logo.`);
    return null;
  }
  try {
    if (fs.statSync(logo).isFile()) return logo;
  } catch {
    // tratado abajo
  }
  warnings.push(`No se encontró el logo "${raw}": el reel se genera sin logo.`);
  return null;
}

/**
 * Se lee en cada petición (sin caché) para poder cambiar de inmobiliaria piloto editando
 * brand.json sin reiniciar el servidor. Nunca lanza: cualquier fallo cae a valores por defecto.
 */
export function loadBrandConfig(file = BRAND_FILE): BrandConfig {
  const warnings: string[] = [];
  let raw: Record<string, unknown> = {};
  let source: BrandConfig['source'] = 'default';

  if (fs.existsSync(file)) {
    try {
      // Los editores de Windows suelen guardar con BOM, que JSON.parse no acepta.
      const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        raw = parsed as Record<string, unknown>;
        source = 'brand.json';
      } else {
        warnings.push('brand.json debe ser un objeto JSON: se usan valores por defecto.');
      }
    } catch {
      warnings.push('brand.json no es un JSON válido: se usan valores por defecto.');
    }
  }

  const primaryColor = normalizeHexColor(raw.primaryColor) ?? DEFAULTS.primaryColor;
  let accentColor = normalizeHexColor(raw.accentColor) ?? DEFAULTS.accentColor;
  if (raw.primaryColor !== undefined && !normalizeHexColor(raw.primaryColor))
    warnings.push(`primaryColor "${String(raw.primaryColor)}" no es #RRGGBB: se usa ${DEFAULTS.primaryColor}.`);

  // El texto va en accentColor sobre cajas de primaryColor: si apenas contrastan, los rótulos serían ilegibles.
  if (contrastRatio(primaryColor, accentColor) < 3) {
    const fallback = luminance(primaryColor) > 0.4 ? '#111111' : '#FFFFFF';
    warnings.push(`accentColor ${accentColor} apenas contrasta con primaryColor ${primaryColor}: se usa ${fallback} para el texto.`);
    accentColor = fallback;
  }

  const showPriceRaw = raw.showPrice;
  const showPrice =
    typeof showPriceRaw === 'boolean' ? showPriceRaw : showPriceRaw === 'false' ? false : DEFAULTS.showPrice;

  const config: BrandConfig = {
    agencyName: text(raw.agencyName, 60),
    primaryColor,
    accentColor,
    logoPath: resolveLogo(raw.logoPath, warnings),
    ctaText: text(raw.ctaText, 80) || DEFAULTS.ctaText,
    showPrice,
    ffmpeg: { primary: toFfmpegColor(primaryColor), accent: toFfmpegColor(accentColor) },
    source,
    warnings,
  };
  return config;
}

export function defaultBrandConfig(): BrandConfig {
  return loadBrandConfig(path.join(PROJECT_ROOT, '__no_brand__.json'));
}
