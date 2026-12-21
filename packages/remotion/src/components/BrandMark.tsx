import { LOGO_BOX, readableOn } from '@reels/core';
import { AbsoluteFill, Img, interpolate, useCurrentFrame } from 'remotion';
import type { TemplateTheme } from '../theme.js';

/** Marca persistente (logo o nombre) durante los clips; se desvanece 12 frames antes de la end card. */
export const BrandMark: React.FC<{ theme: TemplateTheme; until: number }> = ({ theme, until }) => {
  const frame = useCurrentFrame();
  const { brand } = theme;
  if (!brand.watermark) return null;
  const opacity = interpolate(frame, [until - 12, until], [0.9, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  if (opacity <= 0) return null;
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', top: LOGO_BOX.top, left: LOGO_BOX.left, opacity }}>
        {brand.logoSrc ? (
          <Img
            src={brand.logoSrc}
            style={{
              maxWidth: LOGO_BOX.maxWidth,
              maxHeight: LOGO_BOX.maxHeight,
              objectFit: 'contain',
            }}
          />
        ) : (
          <div
            style={{
              fontFamily: theme.bodyFont,
              fontSize: 30,
              fontWeight: 600,
              letterSpacing: '0.18em',
              color: brand.textOnAccent,
              background: brand.accentColor,
              padding: '8px 18px',
              boxShadow: `0 0 0 1px ${readableOn(brand.accentColor)}22`,
            }}
          >
            {brand.name.toUpperCase()}
          </div>
        )}
      </div>
    </AbsoluteFill>
  );
};
