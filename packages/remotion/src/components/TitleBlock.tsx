import type { TextAnimation, TextLayout } from '@reels/core';
import { CENTER_MAX_WIDTH, LOWER_THIRD, SAFE, TOP_BADGE, WIDTH } from '@reels/core';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { fitTwoLines } from '../layout.js';
import { STRONG_TEXT_SHADOW, type TemplateTheme } from '../theme.js';

export interface TitleBlockProps {
  title: string;
  subtitle: string;
  layout: TextLayout;
  animation: TextAnimation;
  delay: number;
  enter: number;
  theme: TemplateTheme;
}

function position(layout: TextLayout): React.CSSProperties {
  switch (layout) {
    case 'lower_third_left':
      return {
        justifyContent: 'flex-end',
        alignItems: 'flex-start',
        paddingBottom: LOWER_THIRD.bottom,
        paddingLeft: SAFE.left,
        paddingRight: LOWER_THIRD.right,
        textAlign: 'left',
      };
    case 'top_badge':
      return {
        justifyContent: 'flex-start',
        alignItems: 'flex-end',
        paddingTop: TOP_BADGE.top,
        paddingLeft: TOP_BADGE.left,
        paddingRight: TOP_BADGE.right,
        textAlign: 'right',
      };
    default:
      return {
        justifyContent: 'center',
        alignItems: 'center',
        paddingTop: SAFE.top,
        paddingBottom: SAFE.bottom,
        textAlign: 'center',
      };
  }
}

/** Rótulo title/subtitle con estilo de rótulo del BrandKit, safe zones y animación. */
export const TitleBlock: React.FC<TitleBlockProps> = ({
  title,
  subtitle,
  layout,
  animation,
  delay,
  enter,
  theme,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (layout === 'clean_no_text' || (!title && !subtitle)) return null;

  const { brand, style } = theme;
  const centered = layout === 'center_bold';
  const maxWidth = centered
    ? CENTER_MAX_WIDTH
    : WIDTH -
      (layout === 'top_badge' ? TOP_BADGE.left + TOP_BADGE.right : SAFE.left + LOWER_THIRD.right);
  const t = style.uppercaseTitles ? title.toUpperCase() : title;
  const fit = fitTwoLines(t, {
    base: centered ? theme.title.base : theme.title.nonCenter,
    min: theme.title.min,
    charEm: theme.title.charEm,
    maxWidth,
  });

  const local = frame - delay;
  const progress = spring({ frame: local, fps, durationInFrames: enter, config: { damping: 200 } });
  const opacity =
    local < 0
      ? 0
      : animation === 'fade_in'
        ? interpolate(local, [0, enter], [0, 1], { extrapolateRight: 'clamp' })
        : progress;
  const lift = animation === 'slide_up' ? (1 - progress) * 60 : 0;

  const label = brand.labelStyle;
  const boxed = label === 'boxed';
  const titleStyle: React.CSSProperties = {
    fontFamily: theme.titleFont,
    fontWeight: theme.titleWeight,
    fontSize: fit.fontSize,
    lineHeight: 1.05,
    letterSpacing: theme.letterSpacing,
    color: boxed ? brand.textOnAccent : '#FFFFFF',
    textShadow: boxed ? 'none' : STRONG_TEXT_SHADOW,
    whiteSpace: 'nowrap',
  };
  const words = (line: string, lineIndex: number) =>
    animation === 'staggered'
      ? line.split(' ').map((w, i) => {
          const wf = local - (lineIndex * 3 + i) * 3;
          const p = spring({ frame: wf, fps, durationInFrames: enter, config: { damping: 200 } });
          return (
            <span
              key={i}
              style={{
                display: 'inline-block',
                opacity: wf < 0 ? 0 : p,
                transform: `translateY(${(1 - p) * 30}px)`,
                marginRight: '0.25em',
              }}
            >
              {w}
            </span>
          );
        })
      : line;

  const accentBar = style.accentLine || label === 'bar';
  return (
    <AbsoluteFill style={{ ...position(layout), display: 'flex', flexDirection: 'column' }}>
      <div
        style={{
          opacity,
          transform: `translateY(${lift}px)`,
          display: 'flex',
          flexDirection: 'column',
          alignItems: centered ? 'center' : layout === 'top_badge' ? 'flex-end' : 'flex-start',
          gap: 14,
          borderLeft: accentBar && !centered ? `6px solid ${brand.primaryColor}` : undefined,
          paddingLeft: accentBar && !centered ? 24 : 0,
        }}
      >
        {accentBar && centered ? (
          <div
            style={{ width: 120, height: 4, background: brand.primaryColor, marginBottom: 10 }}
          />
        ) : null}
        {fit.lines.map((line, i) => (
          <div
            key={i}
            style={{
              ...titleStyle,
              ...(boxed ? { background: brand.accentColor, padding: '6px 22px' } : {}),
            }}
          >
            {words(line, i)}
          </div>
        ))}
        {subtitle ? (
          <div
            style={{
              fontFamily: theme.bodyFont,
              fontWeight: 500,
              fontSize: theme.subtitleSize,
              color: label === 'pill' ? brand.textOnAccent : '#FFFFFF',
              background:
                label === 'pill'
                  ? brand.accentColor
                  : label === 'boxed'
                    ? brand.surfaceColor
                    : 'transparent',
              borderRadius: label === 'pill' ? 999 : 0,
              padding: label === 'pill' || label === 'boxed' ? '8px 26px' : 0,
              textShadow: label === 'plain' || label === 'bar' ? STRONG_TEXT_SHADOW : 'none',
              letterSpacing: '0.04em',
              whiteSpace: 'nowrap',
            }}
          >
            {subtitle}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
