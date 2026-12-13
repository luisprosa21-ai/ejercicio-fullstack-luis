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
  visibleBrandColor,
} from '../components/common';
import { HOOK_ENTER_FRAMES, ReelScaffold, hookTiming } from '../components/Reel';

const ease = Easing.out(Easing.cubic);

/**
 * Warm minimal: tipografía fina y editorial (Cormorant Garamond + DM Sans) y una línea lateral sutil
 * que crece al entrar el texto. Respeta el layout del clip igual que urban_dynamic: centrado, badge
 * superior o lower third, siempre con su scrim detrás.
 */
const WarmScene: React.FC<{ clip: ReelClip; index: number; props: ReelProps }> = ({ clip, index, props }) => {
  const frame = useCurrentFrame();
  const { delay, fromSide, punchFrames, fast } = hookTiming(props, index);
  const subtitle = guardPrice(clip.subtitle, props.brandConfig);
  const hasText = clip.layout !== 'clean_no_text' && Boolean(clip.title || subtitle);
  const layout = effectiveLayout(clip.layout);
  const centered = layout === 'center_bold';
  const right = layout === 'top_badge';
  // Cormorant Garamond 600: ~0.5 em por carácter. Dos líneas como máximo.
  const hook = fitTwoLines(clip.title, { base: 92, min: 64, charEm: 0.5 });
  const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease } as const;

  // Hook: todo asentado en 11 fotogramas con la misma curva suave (ease-out cúbica), el subtítulo con un
  // leve escalonado; resto de clips: tiempos de siempre.
  const t = fast
    ? { scrim: [0, 8], line: [0, HOOK_ENTER_FRAMES], title: [0, HOOK_ENTER_FRAMES], sub: [clip.animation === 'staggered' ? 3 : 2, HOOK_ENTER_FRAMES] }
    : {
        scrim: [delay, delay + 12],
        line: [delay, delay + 16],
        title: [delay + 4, delay + 20],
        sub: [delay + (clip.animation === 'staggered' ? 14 : 10), delay + (clip.animation === 'staggered' ? 28 : 24)],
      };
  const scrim = interpolate(frame, t.scrim, [0, 1], clamp);
  const line = interpolate(frame, t.line, [0, 100], clamp);
  const titleP = interpolate(frame, t.title, [0, 1], clamp);
  const subP = interpolate(frame, t.sub, [0, 1], clamp);
  const shift = (p: number) =>
    fromSide ? `translateX(${(1 - p) * -50}px)` : `translateY(${(1 - p) * (clip.animation === 'slide_up' ? 34 : 18)}px)`;
  const accent = visibleBrandColor(props.brandConfig);

  const texts = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, alignItems: centered ? 'center' : right ? 'flex-end' : 'flex-start' }}>
      {centered ? <div style={{ width: `${line * 0.9}px`, height: 2, backgroundColor: accent, opacity: 0.9, marginBottom: 6 }} /> : null}
      {clip.title ? (
        <div
          style={{
            fontFamily: `${TITLE_FONT}, Georgia, serif`,
            fontSize: centered ? hook.fontSize : 74,
            fontWeight: 600,
            lineHeight: 1.05,
            letterSpacing: -0.3,
            textWrap: 'balance',
            opacity: titleP,
            transform: shift(titleP),
          }}
        >
          {centered ? <TitleLines lines={hook.lines} /> : clip.title}
        </div>
      ) : null}
      {subtitle ? (
        <div
          style={{
            fontFamily: `${BODY_FONT}, ${FALLBACK_STACK}`,
            fontSize: 36,
            fontWeight: 400,
            letterSpacing: 1.5,
            color: 'rgba(255,255,255,0.92)',
            opacity: subP,
            transform: shift(subP),
          }}
        >
          {subtitle}
        </div>
      ) : null}
    </div>
  );

  return (
    <AbsoluteFill>
      <ClipVideo src={clip.src} preview={clip.preview} zoomTo={1.03} punchFrames={punchFrames} label={`CLIP ${index + 1}`} />
      {hasText ? (
        <>
          <Scrim layout={layout} opacity={scrim} strength="strong" />
          <div style={{ position: 'absolute', display: 'flex', color: '#fff', textShadow: STRONG_TEXT_SHADOW, ...layoutBox(layout), ...(right ? { justifyContent: 'flex-end' } : {}) }}>
            {centered ? (
              texts
            ) : (
              // En el badge superior derecho la línea va a la derecha del texto.
              <div style={{ display: 'flex', gap: 26, flexDirection: right ? 'row-reverse' : 'row' }}>
                {/* Línea lateral sutil: 3 px, crece de arriba abajo. */}
                <div style={{ width: 3, alignSelf: 'stretch', display: 'flex', alignItems: 'flex-start' }}>
                  <div style={{ width: '100%', height: `${line}%`, borderRadius: 2, backgroundColor: accent, opacity: 0.9 }} />
                </div>
                {texts}
              </div>
            )}
          </div>
        </>
      ) : null}
    </AbsoluteFill>
  );
};

export const WarmMinimal: React.FC<ReelProps> = (props) => (
  <ReelScaffold
    props={props}
    // Sin wipes: corte (sin transición) o fundido corto de 9 fotogramas (timeline.ts).
    presentationFor={() => fade()}
    renderClip={(clip, i) => <WarmScene clip={clip} index={i} props={props} />}
  />
);
