import {
  FPS,
  HEIGHT,
  WIDTH,
  propsDurationInFrames,
  reelPropsSchema,
  type ReelProps,
} from '@reels/core';
import { Composition } from 'remotion';
import { Reel } from './Reel.js';
import { SAMPLE_PROPS } from './sample-props.js';

export const COMPOSITION_ID = 'Reel';

export const Root: React.FC = () => (
  <Composition
    id={COMPOSITION_ID}
    component={Reel}
    width={WIDTH}
    height={HEIGHT}
    fps={FPS}
    durationInFrames={propsDurationInFrames(SAMPLE_PROPS)}
    defaultProps={SAMPLE_PROPS}
    calculateMetadata={({ props }) => {
      // Las props se validan con Zod también dentro del render (contrato único).
      const parsed: ReelProps = reelPropsSchema.parse(props);
      return { durationInFrames: propsDurationInFrames(parsed), props: parsed };
    }}
  />
);
