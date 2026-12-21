import type { ReelProps } from '@reels/core';
import { AbsoluteFill } from 'remotion';
import { ReelTimeline } from '../components/ReelTimeline.js';
import { makeTheme } from '../theme.js';

/** Viñeta cálida muy suave para unificar el tono de la luz natural. */
const WarmVignette: React.FC = () => (
  <AbsoluteFill
    style={{
      pointerEvents: 'none',
      background:
        'radial-gradient(ellipse 85% 70% at 50% 45%, rgba(0,0,0,0) 60%, rgba(40,22,8,0.28) 100%)',
    }}
  />
);

/** Familiar y luminoso: serif cálida, línea de acento vertical y fundidos cortos. */
export const WarmMinimal: React.FC<ReelProps> = (props) => {
  const theme = makeTheme(props.brand, 'warm_minimal', {
    titleWeight: 600,
    title: { base: 92, min: 64, charEm: 0.5, nonCenter: 74 },
    subtitleSize: 36,
    letterSpacing: '0',
    endCardAlign: 'left',
  });
  return <ReelTimeline props={props} theme={theme} decoration={<WarmVignette />} />;
};
