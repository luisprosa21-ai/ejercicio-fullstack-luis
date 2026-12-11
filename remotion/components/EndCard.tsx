import React from 'react';
import { AbsoluteFill, Img, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { SAFE } from '../timeline';
import type { ReelProps, TemplateId } from '../types';
import { BODY_FONT, FALLBACK_STACK, TEXT_SHADOW, TITLE_FONT, guardPrice, hexToRgba, readableOn, visibleBrandColor } from './common';

/** Velo sobre el fotograma desenfocado: cálido en warm, frío en urban, neutro en editorial. */
const OVERLAY: Record<TemplateId, string> = {
  warm_minimal: 'rgba(22,18,15,0.72)',
  urban_dynamic: 'rgba(12,14,18,0.76)',
  editorial_luxury: 'rgba(16,14,12,0.74)',
};

/** El CTA nunca parte una palabra: una línea, y si es largo se reduce el cuerpo en lugar de saltar. */
export function ctaFontSize(text: string, base = 48): number {
  return text.length > 28 ? Math.max(30, Math.round((base * 28) / text.length)) : base;
}

/**
 * End card de 90 fotogramas sobre el propio inmueble: fotograma del clip hero desenfocado
 * (blur 18 px, escala 1.08) con un velo oscuro de la familia. primaryColor solo como acento
 * (divisor, botón CTA), nunca como fondo plano.
 */
export const EndCard: React.FC<{ props: ReelProps; uppercase?: boolean }> = ({ props, uppercase = false }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { brandConfig: brand, endCard, visualStyle } = props;

  const bgIn = interpolate(frame, [0, 20], [1.14, 1.08], { extrapolateRight: 'clamp' });
  const logoIn = spring({ frame, fps, config: { damping: 14, mass: 0.7 } });
  const divider = interpolate(frame, [10, 30], [0, 160], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const rise = (delay: number) => {
    const p = spring({ frame: frame - delay, fps, config: { damping: 18 } });
    return { opacity: p, transform: `translateY(${(1 - p) * 30}px)` };
  };
  const ctaPop = spring({ frame: frame - 34, fps, config: { damping: 12, mass: 0.6 } });
  const details = guardPrice(endCard.detailsLine, brand);
  const cta = brand.ctaText || endCard.cta;
  const accent = visibleBrandColor(brand);

  return (
    <AbsoluteFill style={{ backgroundColor: '#14110F', overflow: 'hidden' }}>
      {endCard.backgroundUrl ? (
        <AbsoluteFill style={{ transform: `scale(${bgIn})` }}>
          <Img
            src={endCard.backgroundUrl}
            style={{ width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(18px)', transform: 'scale(1.08)' }}
          />
        </AbsoluteFill>
      ) : (
        <AbsoluteFill style={{ background: 'radial-gradient(circle at 50% 35%, #3b342e 0%, #14110F 70%)' }} />
      )}
      <AbsoluteFill style={{ backgroundColor: OVERLAY[visualStyle] ?? OVERLAY.warm_minimal }} />

      <AbsoluteFill
        style={{
          alignItems: 'center',
          padding: `${SAFE.top}px ${SAFE.left}px ${SAFE.bottom}px`,
          color: '#FFFFFF',
          textAlign: 'center',
          textShadow: TEXT_SHADOW,
        }}
      >
        <div style={{ height: 240, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {brand.logoUrl ? (
            <Img
              src={brand.logoUrl}
              style={{ maxWidth: 420, maxHeight: 200, objectFit: 'contain', opacity: logoIn, transform: `scale(${0.8 + 0.2 * logoIn})` }}
            />
          ) : brand.agencyName ? (
            <div
              style={{
                fontFamily: `${BODY_FONT}, ${FALLBACK_STACK}`,
                fontSize: 34,
                letterSpacing: 6,
                padding: '12px 28px',
                border: `2px solid ${hexToRgba(accent, 0.9)}`,
                borderRadius: 8,
                opacity: logoIn * 0.9,
              }}
            >
              {brand.agencyName.toUpperCase()}
            </div>
          ) : null}
        </div>

        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 34 }}>
          {endCard.headline ? (
            <div
              style={{
                ...rise(6),
                fontFamily: `${TITLE_FONT}, ${FALLBACK_STACK}`,
                fontSize: 80,
                fontWeight: visualStyle === 'urban_dynamic' ? 800 : 600,
                lineHeight: 1.08,
                textTransform: uppercase ? 'uppercase' : 'none',
                textWrap: 'balance',
              }}
            >
              {endCard.headline}
            </div>
          ) : null}
          <div style={{ width: divider, height: 4, borderRadius: 2, backgroundColor: accent }} />
          {details ? (
            <div
              style={{
                ...rise(18),
                fontFamily: `${BODY_FONT}, ${FALLBACK_STACK}`,
                fontSize: 44,
                opacity: 0.9 * rise(18).opacity,
                lineHeight: 1.35,
                textWrap: 'balance',
              }}
            >
              {/* Cada dato es indivisible: la línea puede partirse entre "·", nunca dentro de "2 baños". */}
              {details.split('·').map((part, i, all) => (
                <span key={i} style={{ whiteSpace: 'nowrap' }}>
                  {part.trim()}
                  {i < all.length - 1 ? ' · ' : ''}
                </span>
              ))}
            </div>
          ) : null}
          {cta ? (
            <div
              style={{
                marginTop: 18,
                padding: '26px 60px',
                borderRadius: 999,
                backgroundColor: accent,
                color: readableOn(accent),
                fontFamily: `${BODY_FONT}, ${FALLBACK_STACK}`,
                fontSize: ctaFontSize(cta),
                fontWeight: 700,
                whiteSpace: 'nowrap',
                lineHeight: 1.2,
                textShadow: 'none',
                opacity: ctaPop,
                transform: `scale(${0.85 + 0.15 * ctaPop})`,
                boxShadow: '0 12px 40px rgba(0,0,0,0.35)',
              }}
            >
              {cta}
            </div>
          ) : null}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
