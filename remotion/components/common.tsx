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
import { SAFE } from '../timeline';
import type { ReelBrand, ReelProps } from '../types';

export const TITLE_FONT = 'ReelTitle';
export const BODY_FONT = 'ReelBody';
export const FALLBACK_STACK = "'Helvetica Neue', Arial, sans-serif";

/** Carga las fuentes del proyecto (assets/) y retiene el render hasta que estén listas. */
export function useBrandFonts(fonts: ReelProps['fonts']): void {
  const [handle] = useState(() => (fonts.titleUrl || fonts.bodyUrl ? delayRender('Cargando fuentes') : null));
  useEffect(() => {
    if (handle === null) return;
    const entries: Array<[string, string]> = [];
    if (fonts.titleUrl) entries.push([TITLE_FONT, fonts.titleUrl]);
    if (fonts.bodyUrl) entries.push([BODY_FONT, fonts.bodyUrl]);
    Promise.all(
      entries.map(async ([family, url]) => {
        const face = new FontFace(family, `url("${url}")`);
        await face.load();
        document.fonts.add(face);
      }),
    )
      .catch((err) => console.warn('No se pudo cargar una fuente, se usa la de sistema', err))
      .finally(() => continueRender(handle));
  }, [fonts.titleUrl, fonts.bodyUrl, handle]);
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
