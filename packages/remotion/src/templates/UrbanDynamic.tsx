import type { ReelProps } from '@reels/core';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { ReelTimeline } from '../components/ReelTimeline.js';
import { makeTheme } from '../theme.js';

/** Barra de progreso superior en primaryColor (lectura de ritmo en redes). */
const ProgressBar: React.FC<{ color: string }> = ({ color }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          height: 10,
          width: `${(frame / Math.max(1, durationInFrames - 1)) * 100}%`,
          background: color,
        }}
      />
    </AbsoluteFill>
  );
};

/** Urbano: mayúsculas, píldoras de color, slides y barra de progreso. */
export const UrbanDynamic: React.FC<ReelProps> = (props) => {
  const theme = makeTheme(props.brand, 'urban_dynamic', {
    titleWeight: 800,
    title: { base: 96, min: 60, charEm: 0.68, nonCenter: 84 },
    subtitleSize: 38,
    letterSpacing: '-0.01em',
    endCardAlign: 'center',
  });
  return (
    <ReelTimeline
      props={props}
      theme={theme}
      decoration={<ProgressBar color={props.brand.primaryColor} />}
    />
  );
};
