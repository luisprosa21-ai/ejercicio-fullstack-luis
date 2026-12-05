import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { slide } from '@remotion/transitions/slide';
import { SAFE, endCardStart } from '../timeline';
import type { ReelClip, ReelProps } from '../types';
import { BODY_FONT, ClipVideo, FALLBACK_STACK, TITLE_FONT, guardPrice, visibleBrandColor } from '../components/common';
import { ReelScaffold, hookTiming } from '../components/Reel';

/** Posición del bloque de texto según el layout que eligió gpt-5.4, siempre dentro de las Safe Zones. */
function blockPosition(layout: ReelClip['layout']): React.CSSProperties {
  if (layout === 'top_badge') return { top: SAFE.top + 90, left: SAFE.left, right: SAFE.right, alignItems: 'flex-start' };
  if (layout === 'lower_third_left') return { bottom: SAFE.bottom + 10, left: SAFE.left, right: SAFE.right, alignItems: 'flex-start' };
  return { top: 0, bottom: 0, left: SAFE.left, right: SAFE.right, justifyContent: 'center', alignItems: 'center', textAlign: 'center' };
}

function veilFor(layout: ReelClip['layout']): string {
  if (layout === 'top_badge') return 'linear-gradient(to bottom, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0) 40%)';
  if (layout === 'lower_third_left') return 'linear-gradient(to top, rgba(0,0,0,0.65) 0%, rgba(0,0,0,0) 45%)';
  return 'radial-gradient(ellipse at 50% 50%, rgba(0,0,0,0.5) 0%, rgba(0,0,0,0) 65%)';
}

const UrbanScene: React.FC<{ clip: ReelClip; index: number; props: ReelProps }> = ({ clip, index, props }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { delay, fromSide, punchFrames } = hookTiming(props, index);
  const subtitle = guardPrice(clip.subtitle, props.brandConfig);
  const hasText = clip.layout !== 'clean_no_text' && Boolean(clip.title || subtitle);
  const layout = clip.layout === 'clean_no_text' ? 'center_bold' : clip.layout;

  const titleIn = spring({ frame: frame - delay, fps, config: { damping: 11, stiffness: 220, mass: 0.6 } });
  const pillIn = spring({ frame: frame - delay - (clip.animation === 'staggered' ? 10 : 5), fps, config: { damping: 12, stiffness: 200 } });
  const veil = interpolate(frame, [delay, delay + 8], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const { accentColor, primaryColor } = props.brandConfig;

  return (
    <AbsoluteFill>
      <ClipVideo src={clip.src} zoomTo={1.03} punchFrames={punchFrames} label={`CLIP ${index + 1}`} />
      {hasText ? (
        <>
          <AbsoluteFill style={{ opacity: veil, background: veilFor(layout) }} />
          <div style={{ position: 'absolute', display: 'flex', flexDirection: 'column', gap: 22, ...blockPosition(layout) }}>
            {clip.title ? (
              <div
                style={{
                  fontFamily: `${TITLE_FONT}, ${FALLBACK_STACK}`,
                  fontSize: 86,
                  fontWeight: 800,
                  lineHeight: 1.02,
                  textTransform: 'uppercase',
                  color: '#fff',
                  textShadow: '0 4px 18px rgba(0,0,0,0.45)',
                  opacity: titleIn,
                  transform: fromSide
                    ? `translateX(${(1 - titleIn) * -90}px)`
                    : `translateY(${(1 - titleIn) * (clip.animation === 'slide_up' ? 60 : 30)}px) scale(${0.85 + 0.15 * titleIn})`,
                }}
              >
                {clip.title}
              </div>
            ) : null}
            {subtitle ? (
              <div
                style={{
                  alignSelf: layout === 'center_bold' ? 'center' : 'flex-start',
                  padding: '12px 30px',
                  borderRadius: 999,
                  backgroundColor: accentColor,
                  color: primaryColor,
                  fontFamily: `${BODY_FONT}, ${FALLBACK_STACK}`,
                  fontSize: 40,
                  fontWeight: 700,
                  opacity: pillIn,
                  transform: `scale(${0.7 + 0.3 * pillIn})`,
                }}
              >
                {subtitle}
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </AbsoluteFill>
  );
};

/** Barra de progreso fina en primaryColor; desaparece al entrar la end card. */
const ProgressBar: React.FC<{ props: ReelProps }> = ({ props }) => {
  const frame = useCurrentFrame();
  const end = endCardStart(props);
  if (frame >= end) return null;
  const progress = Math.min(1, frame / Math.max(1, end));
  return (
    <div style={{ position: 'absolute', top: 118, left: SAFE.left, right: SAFE.left, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.25)' }}>
      <div style={{ width: `${progress * 100}%`, height: '100%', borderRadius: 3, backgroundColor: visibleBrandColor(props.brandConfig) }} />
    </div>
  );
};

export const UrbanDynamic: React.FC<ReelProps> = (props) => (
  <ReelScaffold
    props={props}
    presentationFor={() => slide({ direction: 'from-right' })}
    renderClip={(clip, i) => <UrbanScene clip={clip} index={i} props={props} />}
    overlay={<ProgressBar props={props} />}
    uppercaseEndCard
  />
);
