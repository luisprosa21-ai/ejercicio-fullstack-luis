/**
 * Visor del editor: isla React con @remotion/player que reproduce la misma composición que el render en
 * servidor (remotion/Root.tsx). Se empaqueta con esbuild (npm run preview:build) en public/preview/preview.js
 * y expone window.ReelPreview para el frontend sin bundler (public/index.html).
 */
import React, { useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Player, type PlayerRef } from '@remotion/player';
import { RealEstateReel } from '../remotion/Root';
import { END_CARD_FRAMES, FPS, HEIGHT, WIDTH, clipStartFrames, computeDurationInFrames, endCardStart } from '../remotion/timeline';
import type { ReelProps } from '../remotion/types';
import { buildPreviewProps, type PreviewInput } from '../src/reel-props';

type Listener = (frame: number) => void;

interface Handle {
  setProps: (props: ReelProps) => void;
  /** El salto se aplica después de que el reproductor tenga las props nuevas (duración incluida). */
  seek: (frame: number) => void;
  player: () => PlayerRef | null;
}

let root: Root | null = null;
let handle: Handle | null = null;
let pending: { props?: ReelProps; frame?: number } = {};
const frameListeners = new Set<Listener>();

const PreviewApp: React.FC<{ initial: ReelProps; onReady: (h: Handle) => void }> = ({ initial, onReady }) => {
  const [props, setProps] = useState(initial);
  const [seek, setSeek] = useState<{ frame: number } | null>(null);
  const ref = useRef<PlayerRef>(null);
  useEffect(() => {
    onReady({ setProps, seek: (frame) => setSeek({ frame }), player: () => ref.current });
  }, [onReady]);
  // setProps y setSeek del mismo tick se confirman juntos: el salto ya ve la duración nueva.
  useEffect(() => {
    if (!seek) return;
    ref.current?.seekTo(Math.min(seek.frame, computeDurationInFrames(props) - 1));
    setSeek(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seek]);
  useEffect(() => {
    const player = ref.current;
    if (!player) return;
    const onFrame = (e: { detail: { frame: number } }) => frameListeners.forEach((l) => l(e.detail.frame));
    player.addEventListener('frameupdate', onFrame);
    return () => player.removeEventListener('frameupdate', onFrame);
  }, []);
  return (
    <Player
      ref={ref}
      component={RealEstateReel}
      inputProps={props}
      durationInFrames={computeDurationInFrames(props)}
      compositionWidth={WIDTH}
      compositionHeight={HEIGHT}
      fps={FPS}
      controls
      showVolumeControls
      clickToPlay
      spaceKeyToPlayOrPause
      doubleClickToFullscreen
      allowFullscreen
      bufferStateDelayInMilliseconds={300}
      acknowledgeRemotionLicense
      style={{ width: '100%', aspectRatio: '9 / 16', borderRadius: 18, overflow: 'hidden', background: '#000' }}
    />
  );
};

/** Monta el visor en el elemento dado (normalmente <div id="remotion-preview">). */
export function mountPreview(element: HTMLElement, props: ReelProps): void {
  unmountPreview();
  root = createRoot(element);
  root.render(
    <PreviewApp
      initial={props}
      onReady={(h) => {
        handle = h;
        if (pending.props) h.setProps(pending.props);
        if (pending.frame !== undefined) h.seek(pending.frame);
        pending = {};
      }}
    />,
  );
}

/** Nuevas props (cualquier cambio del editor): el reproductor se actualiza sin recargar. */
export function updatePreview(props: ReelProps): void {
  if (handle) handle.setProps(props);
  else pending.props = props;
}

/** Salta a un fotograma (inicio de un clip, tarjeta final...). */
export function seekToFrame(frame: number): void {
  const f = Math.max(0, Math.round(frame));
  if (handle) handle.seek(f);
  else pending.frame = f;
}

export function pausePreview(): void {
  handle?.player()?.pause();
}

/** Aviso en cada fotograma (para marcar el clip que se está reproduciendo). Devuelve la baja. */
export function onFrame(listener: Listener): () => void {
  frameListeners.add(listener);
  return () => frameListeners.delete(listener);
}

export function unmountPreview(): void {
  root?.unmount();
  root = null;
  handle = null;
  pending = {};
}

export { buildPreviewProps, clipStartFrames, computeDurationInFrames, endCardStart, END_CARD_FRAMES, FPS };
export type { PreviewInput, ReelProps };
