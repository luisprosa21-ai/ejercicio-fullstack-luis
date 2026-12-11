import React, { useEffect, useState } from 'react';
import {
  AbsoluteFill,
  Audio,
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
import type { ReelBrand, ReelClip, ReelProps, TemplateId } from '../types';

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
export const ClipVideo: React.FC<{ src: string; zoomTo: number; punchFrames?: number; label?: string }> = ({
  src,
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
  return (
    <Audio
      src={src}
      loop
      // "extend": la curva usa el fotograma global aunque la pista se repita; si no, el fade-out no llega al final.
      loopVolumeCurveBehavior="extend"
      volume={(f) =>
        interpolate(f, [0, fadeIn, durationInFrames - fadeOut, durationInFrames], [0, 1, 1, 0], {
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

/** Scrim obligatorio detrás de cualquier texto visible, según dónde se coloca el bloque. */
export function scrimFor(layout: ReelClip['layout']): string {
  if (layout === 'top_badge') return 'linear-gradient(to bottom, rgba(0,0,0,0.52) 0%, rgba(0,0,0,0) 35%)';
  if (layout === 'lower_third_left') return 'linear-gradient(to top, rgba(0,0,0,0.58) 0%, rgba(0,0,0,0.18) 32%, rgba(0,0,0,0) 55%)';
  return 'radial-gradient(circle, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0) 65%)';
}

export const Scrim: React.FC<{ layout: ReelClip['layout']; opacity: number }> = ({ layout, opacity }) => (
  <AbsoluteFill style={{ opacity, background: scrimFor(layout), pointerEvents: 'none' }} />
);

/**
 * Caja del bloque de texto según el layout, dentro de las Safe Zones de Reels/TikTok. El lower third
 * respeta el margen inferior (≥ 260 px) y derecho (≥ 140 px) que deja libre la interfaz de la app.
 */
export function layoutBox(layout: ReelClip['layout']): React.CSSProperties {
  if (layout === 'top_badge') return { top: SAFE.top + 90, left: SAFE.left, right: SAFE.right, alignItems: 'flex-start' };
  if (layout === 'lower_third_left') return { bottom: LOWER_THIRD.bottom, left: SAFE.left, right: LOWER_THIRD.right, alignItems: 'flex-start' };
  return { top: 0, bottom: 0, left: SAFE.left, right: SAFE.right, justifyContent: 'center', alignItems: 'center', textAlign: 'center' };
}

/** Layout efectivo: "clean_no_text" no pinta texto; para cualquier otro valor desconocido, centrado. */
export function effectiveLayout(layout: ReelClip['layout']): Exclude<ReelClip['layout'], 'clean_no_text'> {
  return layout === 'top_badge' || layout === 'lower_third_left' ? layout : 'center_bold';
}
