import type { BrandKit } from '../schemas/brand-kit.js';
import type { ReelPlan } from '../schemas/reel-plan.js';
import { reelPropsSchema, type ReelProps, type ReelPropsClip } from '../schemas/reel-props.js';
import { STYLES } from '../styles.js';
import { secToFrames, totalFrames, transitionFrames } from '../timeline.js';
import { resolveBrand } from './brand.js';

export interface RenderAssets {
  /** URL/ruta del clip de vídeo preprocesado i (solo vídeo). */
  videoClipSrc: (clipIndex: number) => string;
  /** URL/ruta de la foto por índice del lote (solo fotos). */
  photoSrc: (photoIndex: number) => string;
  musicSrc: string | null;
  endCardBackgroundSrc: string | null;
  logoSrc: string | null;
}

/** Traduce un ReelPlan a las props de Remotion (sin renombrados: mismo glosario). */
export function planToProps(plan: ReelPlan, brandKit: BrandKit, assets: RenderAssets): ReelProps {
  const style = STYLES[plan.visualStyle];
  const frames = plan.clips.map((c) =>
    secToFrames(c.kind === 'video' ? c.endSec - c.startSec : c.durationSec),
  );
  const clips: ReelPropsClip[] = plan.clips.map((c, i) => {
    const prev = frames[i - 1];
    const own = frames[i]!;
    const tFrames =
      i === 0 || c.transitionIn === 'cut' || prev === undefined
        ? 0
        : transitionFrames(style.transitionFrames, prev, own);
    const common = {
      durationInFrames: own,
      transitionInFrames: tFrames,
      transitionIn: tFrames === 0 ? ('cut' as const) : c.transitionIn,
      importance: c.importance,
      layout: c.textLayout,
      animation: c.textAnimation,
      title: i === 0 ? plan.hookTitle : c.title,
      subtitle: c.subtitle,
    };
    return c.kind === 'video'
      ? { kind: 'video', src: assets.videoClipSrc(i), ...common }
      : { kind: 'photo', src: assets.photoSrc(c.photoIndex), kenBurns: c.kenBurns, ...common };
  });
  const lastFrames = frames[frames.length - 1] ?? 0;
  const endTransition =
    style.endTransition === 'cut' ? 0 : transitionFrames(style.transitionFrames, lastFrames, 90);
  return reelPropsSchema.parse({
    visualStyle: plan.visualStyle,
    hookVariant: plan.hookVariant,
    brand: resolveBrand(brandKit, style, assets.logoSrc),
    clips,
    musicSrc: plan.musicId === 'none' ? null : assets.musicSrc,
    endCard: {
      headline: plan.endCard.headline,
      detailsLine: plan.endCard.detailsLine,
      cta: plan.endCard.cta,
      backgroundSrc: assets.endCardBackgroundSrc,
      transitionInFrames: endTransition,
    },
  });
}

/** Duración total en frames de unas props (la usa calculateMetadata de Remotion). */
export function propsDurationInFrames(props: ReelProps): number {
  return totalFrames(
    props.clips.map((c) => ({
      durationInFrames: c.durationInFrames,
      transitionInFrames: c.transitionInFrames,
    })),
    props.endCard.transitionInFrames,
  );
}
