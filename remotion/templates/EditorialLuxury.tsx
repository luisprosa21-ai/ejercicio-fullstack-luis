import React from 'react';
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from 'remotion';
import { fade } from '@remotion/transitions/fade';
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
} from '../components/common';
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
  const layout = effectiveLayout(clip.layout);
  const centered = layout === 'center_bold';
  // Playfair Display 600: ~0.56 em por carácter. Dos líneas como máximo.
  const hook = fitTwoLines(clip.title, { base: 86, min: 60, charEm: 0.56 });

  return (
    <AbsoluteFill>
      <ClipVideo src={clip.src} zoomTo={1.04} punchFrames={punchFrames} label={`CLIP ${index + 1}`} />
      {hasText ? (
        <>
          <Scrim layout={layout} opacity={veil} />
          <div
            style={{
              position: 'absolute',
              display: 'flex',
              flexDirection: 'column',
              gap: 18,
              color: '#fff',
              // Scrim sobrio (gama alta) compensado con una sombra de texto algo más densa.
              textShadow: STRONG_TEXT_SHADOW,
              ...layoutBox(layout),
            }}
          >
            {clip.title ? (
              <MaskReveal delay={delay} fromSide={fromSide}>
                <div
                  style={{
                    fontFamily: `${TITLE_FONT}, Georgia, serif`,
                    fontSize: centered ? hook.fontSize : 76,
                    fontWeight: 600,
                    lineHeight: 1.08,
                    letterSpacing: -0.5,
                    textWrap: 'balance',
                  }}
                >
                  {centered ? <TitleLines lines={hook.lines} /> : clip.title}
                </div>
              </MaskReveal>
            ) : null}
            {subtitle ? (
              <MaskReveal delay={subDelay} fromSide={fromSide}>
                <div
                  style={{
                    fontFamily: `${BODY_FONT}, ${FALLBACK_STACK}`,
                    fontSize: 34,
                    letterSpacing: 4,
                    textTransform: 'uppercase',
                    // Blanco atenuado: el color de marca a 34 px se pierde sobre fondos claros o del mismo tono.
                    color: 'rgba(255,255,255,0.9)',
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
