import React from 'react';
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from 'remotion';
import { fade } from '@remotion/transitions/fade';
import { wipe } from '@remotion/transitions/wipe';
import { SAFE } from '../timeline';
import type { ReelClip, ReelProps } from '../types';
import { BODY_FONT, ClipVideo, FALLBACK_STACK, TITLE_FONT, guardPrice, visibleBrandColor } from '../components/common';
import { ReelScaffold, hookTiming } from '../components/Reel';

const ease = Easing.out(Easing.cubic);

const WarmScene: React.FC<{ clip: ReelClip; index: number; props: ReelProps }> = ({ clip, index, props }) => {
  const frame = useCurrentFrame();
  const { delay, fromSide, punchFrames } = hookTiming(props, index);
  const subtitle = guardPrice(clip.subtitle, props.brandConfig);
  const hasText = clip.layout !== 'clean_no_text' && Boolean(clip.title || subtitle);
  const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease } as const;

  const bar = interpolate(frame, [delay, delay + 14], [0, 100], clamp);
  const titleP = interpolate(frame, [delay + 4, delay + 18], [0, 1], clamp);
  const subStart = delay + (clip.animation === 'staggered' ? 14 : 10);
  const subP = interpolate(frame, [subStart, subStart + 14], [0, 1], clamp);
  const shift = (p: number) =>
    fromSide ? `translateX(${(1 - p) * -50}px)` : `translateY(${(1 - p) * (clip.animation === 'slide_up' ? 34 : 18)}px)`;

  return (
    <AbsoluteFill>
      <ClipVideo src={clip.src} zoomTo={1.03} punchFrames={punchFrames} label={`CLIP ${index + 1}`} />
      {hasText ? (
        <>
          <AbsoluteFill
            style={{ opacity: titleP, background: 'linear-gradient(to top, rgba(20,16,12,0.55) 0%, rgba(20,16,12,0.2) 28%, rgba(20,16,12,0) 45%)' }}
          />
          <div style={{ position: 'absolute', left: SAFE.left, right: SAFE.right, bottom: SAFE.bottom + 10, display: 'flex', gap: 28 }}>
            <div style={{ width: 8, borderRadius: 4, alignSelf: 'stretch', display: 'flex', alignItems: 'flex-start' }}>
              <div style={{ width: '100%', height: `${bar}%`, borderRadius: 4, backgroundColor: visibleBrandColor(props.brandConfig) }} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, color: '#fff', textShadow: '0 2px 12px rgba(0,0,0,0.3)' }}>
              {clip.title ? (
                <div
                  style={{
                    fontFamily: `${TITLE_FONT}, ${FALLBACK_STACK}`,
                    fontSize: 68,
                    fontWeight: 600,
                    lineHeight: 1.1,
                    opacity: titleP,
                    transform: shift(titleP),
                  }}
                >
                  {clip.title}
                </div>
              ) : null}
              {subtitle ? (
                <div
                  style={{
                    fontFamily: `${BODY_FONT}, ${FALLBACK_STACK}`,
                    fontSize: 40,
                    color: props.brandConfig.accentColor,
                    opacity: subP,
                    transform: shift(subP),
                  }}
                >
                  {subtitle}
                </div>
              ) : null}
            </div>
          </div>
        </>
      ) : null}
    </AbsoluteFill>
  );
};

export const WarmMinimal: React.FC<ReelProps> = (props) => (
  <ReelScaffold
    props={props}
    presentationFor={(clip) => (clip?.transitionIn === 'wipe' ? wipe({ direction: 'from-left' }) : fade())}
    renderClip={(clip, i) => <WarmScene clip={clip} index={i} props={props} />}
  />
);
