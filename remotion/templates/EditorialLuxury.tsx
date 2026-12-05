import React from 'react';
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from 'remotion';
import { fade } from '@remotion/transitions/fade';
import { SAFE } from '../timeline';
import type { ReelClip, ReelProps } from '../types';
import { BODY_FONT, ClipVideo, FALLBACK_STACK, TITLE_FONT, guardPrice } from '../components/common';
import { ReelScaffold, hookTiming } from '../components/Reel';

const ease = Easing.bezier(0.22, 1, 0.36, 1);

/** Revelado con máscara: el texto sube desde detrás de una línea invisible, sin cajas. */
const MaskReveal: React.FC<{ delay: number; children: React.ReactNode; fromSide?: boolean }> = ({ delay, children, fromSide }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [delay, delay + 20], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease });
  return (
    <div style={{ overflow: 'hidden', paddingBottom: 6 }}>
      <div style={{ transform: fromSide ? `translateX(${(1 - p) * -60}px)` : `translateY(${(1 - p) * 110}%)`, opacity: fromSide ? p : 1 }}>
        {children}
      </div>
    </div>
  );
};

const EditorialScene: React.FC<{ clip: ReelClip; index: number; props: ReelProps }> = ({ clip, index, props }) => {
  const frame = useCurrentFrame();
  const { delay, fromSide, punchFrames } = hookTiming(props, index);
  const subtitle = guardPrice(clip.subtitle, props.brandConfig);
  const hasText = clip.layout !== 'clean_no_text' && Boolean(clip.title || subtitle);
  const veil = interpolate(frame, [delay, delay + 15], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const subDelay = delay + (clip.animation === 'staggered' ? 14 : 8);

  return (
    <AbsoluteFill>
      <ClipVideo src={clip.src} zoomTo={1.04} punchFrames={punchFrames} label={`CLIP ${index + 1}`} />
      {hasText ? (
        <>
          <AbsoluteFill style={{ opacity: veil, background: 'linear-gradient(to top, rgba(10,8,6,0.72) 0%, rgba(10,8,6,0.35) 30%, rgba(10,8,6,0) 52%)' }} />
          <div
            style={{
              position: 'absolute',
              left: SAFE.left,
              right: SAFE.right,
              bottom: SAFE.bottom + 10,
              display: 'flex',
              flexDirection: 'column',
              gap: 18,
              color: '#fff',
              textShadow: '0 2px 14px rgba(0,0,0,0.35)',
            }}
          >
            {clip.title ? (
              <MaskReveal delay={delay} fromSide={fromSide}>
                <div style={{ fontFamily: `${TITLE_FONT}, Georgia, serif`, fontSize: 76, fontWeight: 600, lineHeight: 1.08, letterSpacing: -0.5 }}>
                  {clip.title}
                </div>
              </MaskReveal>
            ) : null}
            {subtitle ? (
              <MaskReveal delay={subDelay} fromSide={fromSide}>
                <div
                  style={{
                    fontFamily: `${BODY_FONT}, ${FALLBACK_STACK}`,
                    fontSize: 36,
                    letterSpacing: 4,
                    textTransform: 'uppercase',
                    color: props.brandConfig.accentColor,
                  }}
                >
                  {subtitle}
                </div>
              </MaskReveal>
            ) : null}
          </div>
        </>
      ) : null}
    </AbsoluteFill>
  );
};

export const EditorialLuxury: React.FC<ReelProps> = (props) => (
  <ReelScaffold
    props={props}
    presentationFor={() => fade()}
    renderClip={(clip, i) => <EditorialScene clip={clip} index={i} props={props} />}
  />
);
