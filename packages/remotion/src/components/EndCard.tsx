import type { ReelProps } from '@reels/core';
import { LOGO_BOX, SAFE, readableOn } from '@reels/core';
import { AbsoluteFill, Img, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { ctaFontSize } from '../layout.js';
import type { TemplateTheme } from '../theme.js';

/** Tarjeta final animada: fondo hero desenfocado, logo, titular, divisor, datos y CTA. */
export const EndCard: React.FC<{ endCard: ReelProps['endCard']; theme: TemplateTheme }> = ({
  endCard,
  theme,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { brand, style } = theme;
  const pop = (delay: number) =>
    spring({ frame: frame - delay, fps, config: { damping: 18, stiffness: 140 } });
  const zoom = interpolate(frame, [0, 20], [1.14, 1.08], { extrapolateRight: 'clamp' });
  const divider = interpolate(frame, [10, 30], [0, 160], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const left = theme.endCardAlign === 'left';
  const headline = style.uppercaseTitles ? endCard.headline.toUpperCase() : endCard.headline;
  const surfaceText = readableOn(brand.surfaceColor);
  const textColor = endCard.backgroundSrc ? '#FFFFFF' : surfaceText;

  return (
    <AbsoluteFill style={{ background: brand.surfaceColor }}>
      {endCard.backgroundSrc ? (
        <>
          <Img
            src={endCard.backgroundSrc}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              filter: 'blur(18px)',
              transform: `scale(${zoom})`,
            }}
          />
          <AbsoluteFill style={{ background: style.endCardVeil }} />
        </>
      ) : null}
      <AbsoluteFill
        style={{
          padding: `${SAFE.top}px ${SAFE.right}px ${SAFE.bottom}px ${SAFE.left}px`,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: left ? 'flex-start' : 'center',
          textAlign: left ? 'left' : 'center',
          gap: 34,
          color: textColor,
        }}
      >
        {brand.logoSrc ? (
          <Img
            src={brand.logoSrc}
            style={{
              maxWidth: LOGO_BOX.maxWidth * 1.4,
              maxHeight: LOGO_BOX.maxHeight * 1.6,
              objectFit: 'contain',
              transform: `scale(${pop(0)})`,
            }}
          />
        ) : (
          <div
            style={{
              fontFamily: theme.bodyFont,
              fontSize: 36,
              letterSpacing: '0.2em',
              opacity: pop(0),
            }}
          >
            {brand.name.toUpperCase()}
          </div>
        )}
        <div
          style={{
            fontFamily: theme.titleFont,
            fontWeight: theme.titleWeight,
            fontSize: 80,
            lineHeight: 1.05,
            letterSpacing: theme.letterSpacing,
            opacity: pop(6),
            transform: `translateY(${(1 - pop(6)) * 40}px)`,
          }}
        >
          {headline}
        </div>
        <div style={{ width: divider, height: 5, background: brand.primaryColor }} />
        {endCard.detailsLine ? (
          <div
            style={{
              fontFamily: theme.bodyFont,
              fontSize: 44,
              lineHeight: 1.3,
              opacity: pop(18),
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: left ? 'flex-start' : 'center',
              columnGap: 18,
            }}
          >
            {endCard.detailsLine.split(' · ').map((part, i) => (
              <span key={i} style={{ whiteSpace: 'nowrap' }}>
                {i > 0 ? '· ' : ''}
                {part}
              </span>
            ))}
          </div>
        ) : null}
        <div
          style={{
            fontFamily: theme.bodyFont,
            fontWeight: 600,
            fontSize: ctaFontSize(endCard.cta),
            background: brand.accentColor,
            color: brand.textOnAccent,
            padding: '22px 48px',
            borderRadius: theme.endCardAlign === 'left' ? 0 : 999,
            whiteSpace: 'nowrap',
            transform: `scale(${pop(34)})`,
          }}
        >
          {endCard.cta}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
