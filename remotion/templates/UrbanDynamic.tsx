import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { slide } from '@remotion/transitions/slide';
import { SAFE, endCardStart } from '../timeline';
import type { ReelClip, ReelProps } from '../types';
import {
  BODY_FONT,
  ClipVideo,
  FALLBACK_STACK,
  STRONG_TEXT_SHADOW,
  Scrim,
  TITLE_FONT,
  TitleLines,
  effectiveLayout,
  fitTwoLines,
  guardPrice,
  layoutBox,
  readableOn,
  visibleBrandColor,
} from '../components/common';
import { HOOK_ENTER_FRAMES, ReelScaffold, hookTiming } from '../components/Reel';

const UrbanScene: React.FC<{ clip: ReelClip; index: number; props: ReelProps }> = ({ clip, index, props }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { delay, fromSide, punchFrames, fast } = hookTiming(props, index);
  const subtitle = guardPrice(clip.subtitle, props.brandConfig);
  const hasText = clip.layout !== 'clean_no_text' && Boolean(clip.title || subtitle);
  const layout = effectiveLayout(clip.layout);
  const centered = layout === 'center_bold';
  // Montserrat 800 en mayúsculas: ~0.68 em por carácter (medido ~0.65). Dos líneas como máximo.
  const hook = fitTwoLines(clip.title.toUpperCase(), { base: 96, min: 60, charEm: 0.68 });

  // Hook: spring sin rebote estirado a 11 fotogramas (titular) y píldora 2 fotogramas detrás, acabando
  // también en el 11; resto de clips: el spring con rebote de siempre.
  const titleIn = fast
    ? spring({ frame, fps, config: { damping: 20, stiffness: 220, mass: 0.6, overshootClamping: true }, durationInFrames: HOOK_ENTER_FRAMES })
    : spring({ frame: frame - delay, fps, config: { damping: 11, stiffness: 220, mass: 0.6 } });
  const pillIn = fast
    ? spring({ frame: frame - 2, fps, config: { damping: 20, stiffness: 200, overshootClamping: true }, durationInFrames: HOOK_ENTER_FRAMES - 2 })
    : spring({ frame: frame - delay - (clip.animation === 'staggered' ? 10 : 5), fps, config: { damping: 12, stiffness: 200 } });
  const veil = interpolate(frame, [delay, delay + (fast ? 6 : 8)], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const badge = visibleBrandColor(props.brandConfig);

  return (
    <AbsoluteFill>
      <ClipVideo src={clip.src} preview={clip.preview} zoomTo={1.03} punchFrames={punchFrames} label={`CLIP ${index + 1}`} />
      {hasText ? (
        <>
          <Scrim layout={layout} opacity={veil} strength="strong" />
          <div style={{ position: 'absolute', display: 'flex', flexDirection: 'column', gap: 22, ...layoutBox(layout) }}>
            {clip.title ? (
              <div
                style={{
                  fontFamily: `${TITLE_FONT}, ${FALLBACK_STACK}`,
                  fontSize: centered ? hook.fontSize : 84,
                  fontWeight: 800,
                  lineHeight: centered ? 1.04 : 1.02,
                  letterSpacing: -0.5,
                  textTransform: 'uppercase',
                  textWrap: 'balance',
                  color: '#fff',
                  textShadow: STRONG_TEXT_SHADOW,
                  opacity: titleIn,
                  transform: fromSide
                    ? `translateX(${(1 - titleIn) * -90}px)`
                    : `translateY(${(1 - titleIn) * (clip.animation === 'slide_up' ? 60 : 30)}px) scale(${0.85 + 0.15 * titleIn})`,
                }}
              >
                {centered ? <TitleLines lines={hook.lines} /> : clip.title}
              </div>
            ) : null}
            {subtitle ? (
              <div
                style={{
                  alignSelf: centered ? 'center' : layout === 'top_badge' ? 'flex-end' : 'flex-start',
                  padding: '12px 30px',
                  borderRadius: 999,
                  backgroundColor: badge,
                  color: readableOn(badge),
                  fontFamily: `${BODY_FONT}, ${FALLBACK_STACK}`,
                  fontSize: 38,
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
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
