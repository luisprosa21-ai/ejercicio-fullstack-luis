import React from 'react';
import { AbsoluteFill, Img, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { SAFE } from '../timeline';
import type { ReelProps } from '../types';
import { BODY_FONT, FALLBACK_STACK, TITLE_FONT, guardPrice, hexToRgba } from './common';

/** End card corporativa de 90 fotogramas: logo, divisor que se expande, titular, datos y píldora CTA. */
export const EndCard: React.FC<{ props: ReelProps; uppercase?: boolean }> = ({ props, uppercase = false }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { brandConfig: brand, endCard } = props;

  const logoIn = spring({ frame, fps, config: { damping: 14, mass: 0.7 } });
  const divider = interpolate(frame, [10, 30], [0, 180], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const rise = (delay: number) => {
    const p = spring({ frame: frame - delay, fps, config: { damping: 18 } });
    return { opacity: p, transform: `translateY(${(1 - p) * 30}px)` };
  };
  const ctaPop = spring({ frame: frame - 34, fps, config: { damping: 12, mass: 0.6 } });
  const details = guardPrice(endCard.detailsLine, brand);
  const cta = brand.ctaText || endCard.cta;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: brand.primaryColor,
        backgroundImage: `radial-gradient(circle at 50% 30%, ${hexToRgba(brand.accentColor, 0.1)} 0%, transparent 60%)`,
        alignItems: 'center',
        padding: `${SAFE.top}px ${SAFE.left}px ${SAFE.bottom}px`,
        color: brand.accentColor,
        textAlign: 'center',
      }}
    >
      <div style={{ height: 240, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {brand.logoUrl ? (
          <Img
            src={brand.logoUrl}
            style={{ maxWidth: 420, maxHeight: 200, objectFit: 'contain', opacity: logoIn, transform: `scale(${0.8 + 0.2 * logoIn})` }}
          />
        ) : brand.agencyName ? (
          <div style={{ fontFamily: `${BODY_FONT}, ${FALLBACK_STACK}`, fontSize: 40, letterSpacing: 6, opacity: logoIn * 0.85 }}>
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
              fontSize: 78,
              fontWeight: 700,
              lineHeight: 1.1,
              textTransform: uppercase ? 'uppercase' : 'none',
            }}
          >
            {endCard.headline}
          </div>
        ) : null}
        <div style={{ width: divider, height: 4, borderRadius: 2, backgroundColor: brand.accentColor }} />
        {details ? (
          <div style={{ ...rise(18), fontFamily: `${BODY_FONT}, ${FALLBACK_STACK}`, fontSize: 46, opacity: 0.85 * rise(18).opacity, lineHeight: 1.3 }}>
            {details}
          </div>
        ) : null}
        {cta ? (
          <div
            style={{
              marginTop: 16,
              padding: '26px 52px',
              borderRadius: 999,
              backgroundColor: brand.accentColor,
              color: brand.primaryColor,
              fontFamily: `${TITLE_FONT}, ${FALLBACK_STACK}`,
              fontSize: 48,
              fontWeight: 700,
              maxWidth: 860,
              lineHeight: 1.2,
              opacity: ctaPop,
              transform: `scale(${0.85 + 0.15 * ctaPop})`,
              boxShadow: `0 12px 40px ${hexToRgba('#000000', 0.25)}`,
            }}
          >
            {cta}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
