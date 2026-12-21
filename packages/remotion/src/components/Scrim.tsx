import type { TextLayout } from '@reels/core';
import { AbsoluteFill } from 'remotion';

const GRADIENTS: Record<Exclude<TextLayout, 'clean_no_text'>, string> = {
  center_bold:
    'radial-gradient(ellipse 90% 45% at 50% 50%, rgba(0,0,0,0.42) 0%, rgba(0,0,0,0.18) 55%, rgba(0,0,0,0) 100%)',
  lower_third_left:
    'linear-gradient(to top, rgba(0,0,0,0.62) 0%, rgba(0,0,0,0.25) 32%, rgba(0,0,0,0) 55%)',
  top_badge:
    'linear-gradient(to bottom, rgba(0,0,0,0.5) 0%, rgba(0,0,0,0.15) 30%, rgba(0,0,0,0) 45%)',
};

/** Degradado de legibilidad específico por layout (paredes blancas, techos). */
export const Scrim: React.FC<{ layout: TextLayout; opacity: number }> = ({ layout, opacity }) => {
  if (layout === 'clean_no_text') return null;
  return <AbsoluteFill style={{ background: GRADIENTS[layout], opacity }} />;
};
