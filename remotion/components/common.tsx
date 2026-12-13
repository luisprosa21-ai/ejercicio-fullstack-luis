import React, { useEffect, useState } from 'react';
import {
  AbsoluteFill,
  Audio,
  Html5Video,
  Img,
  OffthreadVideo,
  continueRender,
  delayRender,
  interpolate,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { fontUrlsFor } from '../fonts';
import { LOWER_THIRD, SAFE } from '../timeline';
import type { ReelBrand, ReelClip, ReelClipPreview, ReelProps, TemplateId } from '../types';

export const TITLE_FONT = 'ReelTitle';
export const BODY_FONT = 'ReelBody';
export const FALLBACK_STACK = "'Helvetica Neue', Arial, sans-serif";

/**
 * Carga la pareja tipográfica de la familia visual (o las fuentes propias de la agencia) y retiene el
 * render hasta que estén listas. Se registran con rango de peso 100–900 para que el navegador nunca
 * sintetice una negrita falsa a partir de un archivo de un solo peso.
 */
export function useBrandFonts(fonts: ReelProps['fonts'], style: TemplateId): void {
  const urls = fontUrlsFor(style, fonts);
  const [handle] = useState(() => delayRender('Cargando fuentes'));
  useEffect(() => {
    const entries: Array<[string, string]> = [
      [TITLE_FONT, urls.title],
      [BODY_FONT, urls.body],
    ];
    Promise.all(
      entries.map(async ([family, url]) => {
        const face = new FontFace(family, `url("${url}")`, { weight: '100 900' });
        await face.load();
        // En la vista previa el estilo cambia sin desmontar: se retira la pareja anterior de esa familia.
        document.fonts.forEach((old) => {
          if (old.family.replace(/"/g, '') === family && old !== face) document.fonts.delete(old);
        });
        document.fonts.add(face);
      }),
    )
      .catch((err) => console.warn('No se pudo cargar una fuente, se usa la de sistema', err))
      .finally(() => continueRender(handle));
  }, [urls.title, urls.body, handle]);
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Última barrera de showPrice: aunque se editen las props a mano en Studio, el precio no se pinta. */
export function guardPrice(text: string, brand: ReelBrand): string {
  if (brand.showPrice || !text) return text;
  return text
    .split('·')
    .map((part) => part.trim())
    .filter((part) => part && !/€|\beur(os)?\b/i.test(part))
    .join(' · ');
}

/**
 * Clip con micro-zoom continuo. Con `punch`, los primeros fotogramas van más cerrados y cortan
 * al plano estable (hook quick_flash). Sin src se pinta un placeholder (Studio con props de ejemplo).
 */
export const ClipVideo: React.FC<{ src: string; preview?: ReelClipPreview; zoomTo: number; punchFrames?: number; label?: string }> = ({
  src,
  preview,
  zoomTo,
  punchFrames = 0,
  label,
}) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const zoom =
    punchFrames > 0 && frame < punchFrames
      ? 1.12
      : interpolate(frame, [punchFrames, durationInFrames], [1, zoomTo], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ overflow: 'hidden', backgroundColor: '#111' }}>
      <AbsoluteFill style={{ transform: `scale(${zoom})` }}>
        {src ? (
          <OffthreadVideo src={src} muted style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        ) : preview ? (
          <PreviewSource preview={preview} />
        ) : (
          <AbsoluteFill
            style={{
              background: 'linear-gradient(160deg, #3a4a5a 0%, #8a9aa8 55%, #d8c8a8 100%)',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'rgba(255,255,255,0.35)',
              fontSize: 54,
              fontFamily: FALLBACK_STACK,
              letterSpacing: 4,
            }}
          >
            {label ?? 'CLIP'}
          </AbsoluteFill>
        )}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/** Etalonaje ligero del preprocesado de FFmpeg (eq contrast/brightness/saturation), aproximado con CSS. */
const PREVIEW_GRADE = 'contrast(1.05) brightness(1.02) saturate(1.08)';

/**
 * Vista previa del editor (@remotion/player): el tramo del vídeo bruto con <Html5Video>, que funciona
 * en el navegador (<OffthreadVideo> solo existe en el render). Reproduce el encuadre del preprocesado:
 * vertical recortado al centro; horizontal encajado sobre un fondo desenfocado. Si el navegador no puede
 * decodificar el archivo (p. ej. HEVC), se muestra el fotograma fijo del plano.
 */
const PreviewSource: React.FC<{ preview: ReelClipPreview }> = ({ preview }) => {
  const { fps } = useVideoConfig();
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [preview.url]);
  const fit = preview.vertical ? 'cover' : 'contain';
  const media = failed ? (
    preview.posterUrl ? <img src={preview.posterUrl} alt="" style={{ width: '100%', height: '100%', objectFit: fit, filter: PREVIEW_GRADE }} /> : null
  ) : (
    <Html5Video
      src={preview.url}
      trimBefore={Math.max(0, Math.round(preview.startSec * fps))}
      muted
      pauseWhenBuffering
      acceptableTimeShiftInSeconds={0.3}
      onError={() => setFailed(true)}
      style={{ width: '100%', height: '100%', objectFit: fit, filter: PREVIEW_GRADE }}
    />
  );
  if (preview.vertical) return <AbsoluteFill>{media}</AbsoluteFill>;
  return (
    <AbsoluteFill style={{ backgroundColor: '#111' }}>
      {preview.posterUrl ? (
        <img
          src={preview.posterUrl}
          alt=""
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(28px) brightness(0.9)', transform: 'scale(1.15)' }}
        />
      ) : null}
      <AbsoluteFill>{media}</AbsoluteFill>
    </AbsoluteFill>
  );
};

/** Logo en la esquina superior segura, por encima de cualquier texto (los textos empiezan más abajo). */
export const BrandLogo: React.FC<{ brand: ReelBrand; top?: number }> = ({ brand, top = 150 }) => {
  if (!brand.logoUrl) return null;
  return (
    <Img
      src={brand.logoUrl}
      style={{
        position: 'absolute',
        top,
        left: SAFE.left,
        maxWidth: 260,
        maxHeight: 96,
        objectFit: 'contain',
        opacity: 0.9,
        filter: 'drop-shadow(0 2px 6px rgba(0,0,0,0.35))',
      }}
    />
  );
};

/** Música con fade-in de 0.5 s y fade-out de 1.2 s sobre la duración total de la composición. */
export const Music: React.FC<{ src: string | null }> = ({ src }) => {
  const { durationInFrames, fps } = useVideoConfig();
  if (!src) return null;
  const fadeIn = Math.round(0.5 * fps);
  const fadeOut = Math.round(1.2 * fps);
  // durationInFrames sale de useVideoConfig(): en el render es el de calculateMetadata y en el visor el del
  // <Player>, recalculado en cada cambio. El volumen llega a 0 justo en el último fotograma del reel; la
  // pista está fuera de cualquier <Sequence>, así que termina exactamente con la composición.
  const last = Math.max(1, durationInFrames - 1);
  return (
    <Audio
      src={src}
      loop
      // "extend": la curva usa el fotograma global aunque la pista se repita; si no, el fade-out no llega al final.
      loopVolumeCurveBehavior="extend"
      volume={(f) =>
        interpolate(f, [0, Math.min(fadeIn, last - 1), Math.max(Math.min(fadeIn, last - 1) + 1, last - fadeOut), last], [0, 1, 1, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        })
      }
    />
  );
};

function luminance(hex: string): number {
  const c = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(c.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** primaryColor para barras y acentos sobre imagen, salvo que sea tan oscuro que desaparezca sobre el degradado. */
export function visibleBrandColor(brand: ReelBrand): string {
  return luminance(brand.primaryColor) < 0.04 ? brand.accentColor : brand.primaryColor;
}

/** Texto legible (blanco o casi negro) sobre un color de marca usado como fondo de botón o badge. */
export function readableOn(hex: string): string {
  return luminance(hex) > 0.45 ? '#14110F' : '#FFFFFF';
}

/** Sombra sutil común a todos los textos sobre vídeo (el scrim hace el trabajo pesado). */
export const TEXT_SHADOW = '0 2px 10px rgba(0,0,0,0.35), 0 1px 2px rgba(0,0,0,0.25)';
/** Titulares blancos que pueden caer sobre paredes blancas o techos iluminados (urban, warm). */
export const STRONG_TEXT_SHADOW = '0 2px 12px rgba(0,0,0,0.65), 0 1px 3px rgba(0,0,0,0.35)';

/**
 * Scrim obligatorio detrás de cualquier texto visible, según dónde se coloca el bloque. "strong" (urban
 * y warm, con titulares blancos que caen sobre paredes y techos claros) sube un poco la opacidad del
 * lower third y del badge superior sin oscurecer el resto de la imagen.
 */
export function scrimFor(layout: ReelClip['layout'], strength: 'normal' | 'strong' = 'normal'): string {
  const strong = strength === 'strong';
  if (layout === 'top_badge') {
    return strong
      ? 'linear-gradient(to bottom, rgba(0,0,0,0.72) 0%, rgba(0,0,0,0.34) 30%, rgba(0,0,0,0) 50%)'
      : 'linear-gradient(to bottom, rgba(0,0,0,0.65) 0%, rgba(0,0,0,0.28) 28%, rgba(0,0,0,0) 48%)';
  }
  if (layout === 'lower_third_left') {
    return strong
      ? 'linear-gradient(to top, rgba(0,0,0,0.66) 0%, rgba(0,0,0,0.30) 34%, rgba(0,0,0,0) 56%)'
      : 'linear-gradient(to top, rgba(0,0,0,0.58) 0%, rgba(0,0,0,0.18) 32%, rgba(0,0,0,0) 55%)';
  }
  return 'radial-gradient(circle, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0) 65%)';
}

export const Scrim: React.FC<{ layout: ReelClip['layout']; opacity: number; strength?: 'normal' | 'strong' }> = ({
  layout,
  opacity,
  strength = 'normal',
}) => <AbsoluteFill style={{ opacity, background: scrimFor(layout, strength), pointerEvents: 'none' }} />;

/**
 * Caja del bloque de texto según el layout, dentro de las Safe Zones de Reels/TikTok:
 * - top_badge arriba a la DERECHA, alineado a la derecha y sin invadir la columna del logo (arriba a la
 *   izquierda), para que no compitan;
 * - lower_third_left a ≥ 260 px del borde inferior y ≥ 140 px del derecho;
 * - center_bold centrado con un ancho máximo de CENTER_MAX_WIDTH.
 */
export function layoutBox(layout: ReelClip['layout']): React.CSSProperties {
  if (layout === 'top_badge') {
    return { top: SAFE.top + 110, right: SAFE.right, left: SAFE.left + LOGO_COLUMN, alignItems: 'flex-end', textAlign: 'right' };
  }
  if (layout === 'lower_third_left') return { bottom: LOWER_THIRD.bottom, left: SAFE.left, right: LOWER_THIRD.right, alignItems: 'flex-start' };
  return { top: 0, bottom: 0, left: SAFE.left, right: SAFE.right, justifyContent: 'center', alignItems: 'center', textAlign: 'center' };
}

/** Ancho que reserva el logo en la esquina superior izquierda (BrandLogo: maxWidth 260 + aire). */
const LOGO_COLUMN = 120;
/** Ancho útil del titular centrado (el contenedor center_bold mide 1080 − 80 − 150 = 850 px). */
export const CENTER_MAX_WIDTH = 840;

/**
 * Titular centrado en 2 líneas como máximo: si cabe en una línea al cuerpo base, una; si no, se parte
 * en dos líneas equilibradas por palabras y se reduce el cuerpo hasta que la más larga quepa. Las líneas
 * van con white-space: nowrap, así que el navegador nunca puede crear una tercera.
 * charEm: ancho medio de carácter de la fuente en em (conservador, medido sobre los renders).
 */
export function fitTwoLines(
  text: string,
  opts: { base: number; min: number; charEm: number; maxWidth?: number },
): { lines: string[]; fontSize: number } {
  const maxWidth = opts.maxWidth ?? CENTER_MAX_WIDTH;
  const width = (s: string, size: number) => s.length * opts.charEm * size;
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1 || width(text, opts.base) <= maxWidth) {
    const size = Math.min(opts.base, Math.floor(maxWidth / Math.max(1, text.length * opts.charEm)));
    return { lines: [text.trim()], fontSize: Math.max(opts.min, size) };
  }
  let best: string[] = [text];
  let longest = Infinity;
  for (let i = 1; i < words.length; i++) {
    const pair = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    const l = Math.max(pair[0].length, pair[1].length);
    if (l < longest) {
      longest = l;
      best = pair;
    }
  }
  const size = Math.min(opts.base, Math.floor(maxWidth / (longest * opts.charEm)));
  return { lines: best, fontSize: Math.max(opts.min, size) };
}

export const TitleLines: React.FC<{ lines: string[] }> = ({ lines }) => (
  <>
    {lines.map((line, i) => (
      <span key={i} style={{ display: 'block', whiteSpace: 'nowrap' }}>
        {line}
      </span>
    ))}
  </>
);

/** Layout efectivo: "clean_no_text" no pinta texto; para cualquier otro valor desconocido, centrado. */
export function effectiveLayout(layout: ReelClip['layout']): Exclude<ReelClip['layout'], 'clean_no_text'> {
  return layout === 'top_badge' || layout === 'lower_third_left' ? layout : 'center_bold';
}
