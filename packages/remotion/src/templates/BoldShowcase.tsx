import type { ReelProps } from '@reels/core';
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { ReelTimeline } from '../components/ReelTimeline.js';
import { makeTheme } from '../theme.js';

/** Franja diagonal de marca en la esquina inferior (identidad de "oportunidad"). */
const CornerStripe: React.FC<{ primary: string; accent: string }> = ({ primary, accent }) => {
  const frame = useCurrentFrame();
  const x = interpolate(frame, [0, 12], [-400, 0], { extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden' }}>
      <div
        style={{
          position: 'absolute',
          left: x - 120,
          bottom: 90,
          width: 520,
          height: 26,
          background: primary,
          transform: 'rotate(-35deg)',
          transformOrigin: 'left bottom',
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: x - 120,
          bottom: 40,
          width: 520,
          height: 12,
          background: accent,
          transform: 'rotate(-35deg)',
          transformOrigin: 'left bottom',
        }}
      />
    </AbsoluteFill>
  );
};

/** Inversión y reformas: tipografía de impacto en cajas de color, wipes y datos visibles. */
export const BoldShowcase: React.FC<ReelProps> = (props) => {
  const theme = makeTheme(props.brand, 'bold_showcase', {
    titleWeight: 400,
    title: { base: 100, min: 62, charEm: 0.66, nonCenter: 86 },
    subtitleSize: 38,
    letterSpacing: '0.01em',
    endCardAlign: 'left',
  });
  return (
    <ReelTimeline
      props={props}
      theme={theme}
      decoration={
        <CornerStripe primary={props.brand.primaryColor} accent={props.brand.accentColor} />
      }
    />
  );
};
