import React from 'react';
import { Composition, type CalculateMetadataFunction } from 'remotion';
import { defaultProps } from './default-props';
import { FPS, HEIGHT, WIDTH, computeDurationInFrames } from './timeline';
import type { ReelProps } from './types';
import { EditorialLuxury } from './templates/EditorialLuxury';
import { UrbanDynamic } from './templates/UrbanDynamic';
import { WarmMinimal } from './templates/WarmMinimal';

export const RealEstateReel: React.FC<ReelProps> = (props) => {
  if (props.visualStyle === 'urban_dynamic') return <UrbanDynamic {...props} />;
  if (props.visualStyle === 'warm_minimal') return <WarmMinimal {...props} />;
  return <EditorialLuxury {...props} />;
};

// Duración dinámica: clips + 3 s de end card - solapes de transición (misma cuenta que TransitionSeries).
const calculateMetadata: CalculateMetadataFunction<ReelProps> = ({ props }) => ({
  durationInFrames: computeDurationInFrames(props),
});

export const RemotionRoot: React.FC = () => (
  <Composition
    id="RealEstateReel"
    component={RealEstateReel}
    width={WIDTH}
    height={HEIGHT}
    fps={FPS}
    durationInFrames={computeDurationInFrames(defaultProps)}
    defaultProps={defaultProps}
    calculateMetadata={calculateMetadata}
  />
);
