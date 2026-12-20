import type { ReelProps, ReelPropsClip, Transition } from '@reels/core';
import { END_CARD_FRAMES, HEIGHT, WIDTH, propsDurationInFrames } from '@reels/core';
import { TransitionSeries, linearTiming, type TransitionPresentation } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { slide } from '@remotion/transitions/slide';
import { wipe } from '@remotion/transitions/wipe';
import { Fragment } from 'react';
import { AbsoluteFill, Audio, interpolate, useCurrentFrame } from 'remotion';
import { hookTiming, musicVolume } from '../layout.js';
import type { TemplateTheme } from '../theme.js';
import { BrandMark } from './BrandMark.js';
import { ClipMedia } from './ClipMedia.js';
import { EndCard } from './EndCard.js';
import { Scrim } from './Scrim.js';
import { TitleBlock } from './TitleBlock.js';

type AnyPresentation = TransitionPresentation<Record<string, unknown>>;

function presentation(t: Exclude<Transition, 'cut'>): AnyPresentation {
  switch (t) {
    case 'fade':
      return fade() as AnyPresentation;
    case 'slide':
      return slide({ direction: 'from-right' }) as AnyPresentation;
    case 'wipe':
      return wipe({ direction: 'from-left' }) as AnyPresentation;
  }
}

const ClipScene: React.FC<{
  clip: ReelPropsClip;
  index: number;
  props: ReelProps;
  theme: TemplateTheme;
}> = ({ clip, index, props, theme }) => {
  const frame = useCurrentFrame();
  const hook = index === 0 ? hookTiming(props.hookVariant) : null;
  const delay = hook ? hook.textDelay : Math.max(4, clip.transitionInFrames);
  const enter = hook ? hook.enter : 14;
  const scrimOpacity = interpolate(frame, [delay - 4, delay + enter], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  return (
    <AbsoluteFill style={{ background: '#000' }}>
      <ClipMedia clip={clip} zoomTo={theme.style.zoomTo} punchIn={hook?.punchIn ?? 0} />
      <Scrim layout={clip.layout} opacity={scrimOpacity} />
      <TitleBlock
        title={clip.title}
        subtitle={clip.subtitle}
        layout={clip.layout}
        animation={clip.animation}
        delay={delay}
        enter={enter}
        theme={theme}
      />
    </AbsoluteFill>
  );
};

export interface ReelTimelineProps {
  props: ReelProps;
  theme: TemplateTheme;
  /** Capa de decoración propia de la plantilla (barra de progreso, marcos…). */
  decoration?: React.ReactNode;
}

/** Línea de tiempo común: clips + transiciones + end card + marca + música. */
export const ReelTimeline: React.FC<ReelTimelineProps> = ({ props, theme, decoration }) => {
  const total = propsDurationInFrames(props);
  const endStart = total - END_CARD_FRAMES;
  const endTransition = props.endCard.transitionInFrames > 0 ? theme.style.endTransition : 'cut';
  return (
    <AbsoluteFill style={{ background: '#000', width: WIDTH, height: HEIGHT }}>
      <TransitionSeries>
        {props.clips.map((clip, i) => (
          <Fragment key={i}>
            {i > 0 && clip.transitionInFrames > 0 && clip.transitionIn !== 'cut' ? (
              <TransitionSeries.Transition
                presentation={presentation(clip.transitionIn)}
                timing={linearTiming({ durationInFrames: clip.transitionInFrames })}
              />
            ) : null}
            <TransitionSeries.Sequence durationInFrames={clip.durationInFrames}>
              <ClipScene clip={clip} index={i} props={props} theme={theme} />
            </TransitionSeries.Sequence>
          </Fragment>
        ))}
        {endTransition !== 'cut' ? (
          <TransitionSeries.Transition
            presentation={presentation(endTransition)}
            timing={linearTiming({ durationInFrames: props.endCard.transitionInFrames })}
          />
        ) : null}
        <TransitionSeries.Sequence durationInFrames={END_CARD_FRAMES}>
          <EndCard endCard={props.endCard} theme={theme} />
        </TransitionSeries.Sequence>
      </TransitionSeries>
      {decoration}
      <BrandMark theme={theme} until={endStart} />
      {props.musicSrc ? (
        <Audio
          src={props.musicSrc}
          loop
          loopVolumeCurveBehavior="extend"
          volume={(f) => musicVolume(f, total)}
        />
      ) : null}
    </AbsoluteFill>
  );
};
