import type { ReelProps } from '@reels/core';
import { SAFE } from '@reels/core';
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { ReelTimeline } from '../components/ReelTimeline.js';
import { makeTheme } from '../theme.js';

/** Marco fino editorial que se dibuja al inicio (sello de revista). */
const EditorialFrame: React.FC<{ color: string }> = ({ color }) => {
  const frame = useCurrentFrame();
  const reveal = interpolate(frame, [0, 24], [0, 1], { extrapolateRight: 'clamp' });
  const inset = 44;
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div
        style={{
          position: 'absolute',
          inset,
          border: `2px solid ${color}`,
          opacity: 0.55 * reveal,
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: SAFE.left,
          right: SAFE.right,
          bottom: inset + 26,
          height: 1,
          background: color,
          opacity: 0.4 * reveal,
        }}
      />
    </AbsoluteFill>
  );
};

/** Gama alta: serif, ritmo pausado, fundidos largos y end card centrada. */
export const EditorialLuxury: React.FC<ReelProps> = (props) => {
  const theme = makeTheme(props.brand, 'editorial_luxury', {
    titleWeight: 600,
    title: { base: 86, min: 60, charEm: 0.56, nonCenter: 76 },
    subtitleSize: 34,
    letterSpacing: '0.01em',
    endCardAlign: 'center',
  });
  return (
    <ReelTimeline
      props={props}
      theme={theme}
      decoration={<EditorialFrame color={props.brand.primaryColor} />}
    />
  );
};
