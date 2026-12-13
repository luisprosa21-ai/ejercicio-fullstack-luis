import React from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { TransitionSeries, linearTiming, type TransitionPresentation } from '@remotion/transitions';
import { END_CARD_FRAMES, endCardStart, transitionFrames } from '../timeline';
import type { ReelClip, ReelProps } from '../types';
import { BrandLogo, Music, useBrandFonts } from './common';
import { EndCard } from './EndCard';

/** Precarga de cada plano en la vista previa del navegador (≈ 1,5 s a 30 fps). */
export const PREVIEW_PREMOUNT_FRAMES = 45;

export type ClipRenderer = (clip: ReelClip, index: number) => React.ReactNode;

/**
 * Esqueleto común de las plantillas: TransitionSeries con los clips + end card, logo persistente,
 * música y capas superiores (p. ej. barra de progreso). Cada plantilla aporta su transición y su escena.
 */
export const ReelScaffold: React.FC<{
  props: ReelProps;
  presentationFor: (clip: ReelClip | null) => TransitionPresentation<Record<string, unknown>>;
  renderClip: ClipRenderer;
  overlay?: React.ReactNode;
  uppercaseEndCard?: boolean;
}> = ({ props, presentationFor, renderClip, overlay, uppercaseEndCard }) => {
  useBrandFonts(props.fonts, props.visualStyle);
  const items: React.ReactNode[] = [];

  props.clips.forEach((clip, i) => {
    const t = transitionFrames(props, i);
    if (i > 0 && t > 0) {
      items.push(
        <TransitionSeries.Transition key={`t${i}`} presentation={presentationFor(clip)} timing={linearTiming({ durationInFrames: t })} />,
      );
    }
    items.push(
      // Solo en el visor del editor: el siguiente <Html5Video> se monta y busca su fotograma 1,5 s antes del
      // corte, así no hay tirones al cambiar de plano. En el render (sin preview) no cambia nada.
      <TransitionSeries.Sequence key={`c${i}`} durationInFrames={clip.durationInFrames} premountFor={clip.preview ? PREVIEW_PREMOUNT_FRAMES : undefined}>
        {renderClip(clip, i)}
      </TransitionSeries.Sequence>,
    );
  });

  const toEnd = transitionFrames(props, props.clips.length);
  if (toEnd > 0) {
    items.push(<TransitionSeries.Transition key="tend" presentation={presentationFor(null)} timing={linearTiming({ durationInFrames: toEnd })} />);
  }
  items.push(
    <TransitionSeries.Sequence key="end" durationInFrames={END_CARD_FRAMES}>
      <EndCard props={props} uppercase={uppercaseEndCard} />
    </TransitionSeries.Sequence>,
  );

  return (
    <AbsoluteFill style={{ backgroundColor: '#000' }}>
      <TransitionSeries>{items}</TransitionSeries>
      {overlay}
      <PersistentLogo props={props} />
      <Music src={props.musicUrl} />
    </AbsoluteFill>
  );
};

/**
 * Fotogramas en los que el texto del hook (clip 1) llega al 100 % de opacidad y a su posición final:
 * el primer segundo decide el scroll-stop, así que el titular se lee desde el fotograma 0.
 */
export const HOOK_ENTER_FRAMES = 11;

/**
 * Entrada del texto del primer clip según la variante de hook. En el hook no hay retardo (delay 0) y
 * "fast" indica a las plantillas que comprimen su entrada en HOOK_ENTER_FRAMES. El resto de clips
 * conserva sus curvas.
 */
export function hookTiming(props: ReelProps, index: number): { delay: number; fromSide: boolean; punchFrames: number; fast: boolean } {
  if (index !== 0) return { delay: 0, fromSide: false, punchFrames: 0, fast: false };
  const first = props.clips[0];
  if (props.hookVariant === 'clean_reveal_side') return { delay: 0, fromSide: true, punchFrames: 0, fast: true };
  if (props.hookVariant === 'quick_flash' && first && first.durationInFrames >= 72) return { delay: 0, fromSide: false, punchFrames: 9, fast: true };
  return { delay: 0, fromSide: false, punchFrames: 0, fast: true };
}

/** El watermark va fuera de la serie: no se desliza con las transiciones y se apaga al entrar la end card. */
const PersistentLogo: React.FC<{ props: ReelProps }> = ({ props }) => {
  const frame = useCurrentFrame();
  const start = endCardStart(props);
  const opacity = interpolate(frame, [start - 12, start], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  if (opacity <= 0 || props.brandConfig.watermark === false) return null;
  return (
    <AbsoluteFill style={{ opacity, pointerEvents: 'none' }}>
      <BrandLogo brand={props.brandConfig} />
    </AbsoluteFill>
  );
};
