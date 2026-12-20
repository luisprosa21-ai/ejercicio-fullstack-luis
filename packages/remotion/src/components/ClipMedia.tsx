import type { ReelPropsClip } from '@reels/core';
import { Img, OffthreadVideo, interpolate, useCurrentFrame } from 'remotion';
import { kenBurnsAt } from '../layout.js';

const cover: React.CSSProperties = { width: '100%', height: '100%', objectFit: 'cover' };

/** Medio de un clip: vídeo preprocesado (micro-zoom tipo gimbal) o foto con Ken Burns. */
export const ClipMedia: React.FC<{ clip: ReelPropsClip; zoomTo: number; punchIn: number }> = ({
  clip,
  zoomTo,
  punchIn,
}) => {
  const frame = useCurrentFrame();
  const progress = frame / Math.max(1, clip.durationInFrames - 1);
  const punch =
    punchIn > 0 ? interpolate(frame, [0, punchIn], [1.12, 1], { extrapolateRight: 'clamp' }) : 1;

  if (clip.kind === 'photo') {
    const kb = kenBurnsAt(clip.kenBurns, progress, zoomTo);
    return (
      <Img
        src={clip.src}
        style={{
          ...cover,
          transform: `scale(${kb.scale * punch}) translate(${kb.x}%, ${kb.y}%)`,
        }}
      />
    );
  }
  const zoom = interpolate(progress, [0, 1], [1, zoomTo]) * punch;
  return <OffthreadVideo src={clip.src} muted style={{ ...cover, transform: `scale(${zoom})` }} />;
};
