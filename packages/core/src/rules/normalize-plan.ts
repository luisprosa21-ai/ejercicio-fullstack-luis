import type { BrandKit } from '../schemas/brand-kit.js';
import type { PropertyFacts } from '../schemas/property.js';
import {
  aiPhotoPlanSchema,
  aiVideoPlanSchema,
  reelPlanSchema,
  VISUAL_HIGHLIGHT_MAX,
  type AiPhotoPlan,
  type AiVideoPlan,
  type PlanClip,
  type ReelPlan,
} from '../schemas/reel-plan.js';
import { DEFAULT_MUSIC_ID, findTrack, tracksForStyle } from '../music.js';
import { STYLES } from '../styles.js';
import type { HookVariant, MediaKind, StyleId } from '../vocab.js';
import { applyArtDirection } from './art-direction.js';
import {
  COPY_DEFAULTS,
  COPY_LIMITS,
  buildDetailsLine,
  cleanLabel,
  dedupeSubtitle,
  fallbackHeadline,
  mentionsPrice,
  type CopyContext,
} from './copy.js';
import { hasValidPrice, parseNoteFacts, resolveFacts } from './facts.js';
import { suspiciousPhrases } from './note.js';
import { sanitizePhotoClips } from './photo-clips.js';
import { isRejectedServiceArea } from './service-areas.js';
import { limitWords, truncate } from './text.js';
import { sanitizeVideoClips } from './video-clips.js';

export class PlanValidationError extends Error {
  constructor(
    message: string,
    readonly issues: unknown,
  ) {
    super(message);
    this.name = 'PlanValidationError';
  }
}

export interface NormalizeContext {
  mediaKind: MediaKind;
  /** Duración del vídeo bruto (obligatoria si mediaKind = video). */
  durationSec?: number;
  /** Número de fotos del lote (obligatorio si mediaKind = photos). */
  photoCount?: number;
  facts: PropertyFacts;
  note?: string | undefined;
  brandKit: BrandKit;
  forcedStyle: StyleId | null;
  /** Ids de pistas presentes en disco. */
  availableMusicIds: ReadonlySet<string>;
}

function parseAi(raw: unknown, kind: MediaKind): AiVideoPlan | AiPhotoPlan {
  const schema = kind === 'video' ? aiVideoPlanSchema : aiPhotoPlanSchema;
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new PlanValidationError(
      'La respuesta de la IA no cumple el esquema',
      parsed.error.issues,
    );
  }
  return parsed.data;
}

function pickMusic(
  aiId: string,
  style: StyleId,
  available: ReadonlySet<string>,
): ReelPlan['musicId'] {
  const track = findTrack(aiId);
  if (track && available.has(track.id) && track.styles.includes(style)) return track.id;
  const forStyle = tracksForStyle(style).find(
    (t) => available.has(t.id) && t.id !== DEFAULT_MUSIC_ID,
  );
  if (forStyle) return forStyle.id;
  return available.has(DEFAULT_MUSIC_ID) ? DEFAULT_MUSIC_ID : 'none';
}

/** `quick_flash` (punch-in + texto a 0,3 s) necesita un hook de al menos 2,4 s para leerse. */
export const QUICK_FLASH_MIN_HOOK_SEC = 2.4;

function clipDurationSec(clip: PlanClip): number {
  return clip.kind === 'video' ? clip.endSec - clip.startSec : clip.durationSec;
}

/** Fallback determinista: `quick_flash` con un hook corto pasa a `full_centered`. */
export function resolveHookVariant(variant: HookVariant, hook: PlanClip | undefined): HookVariant {
  if (variant !== 'quick_flash') return variant;
  if (hook && clipDurationSec(hook) >= QUICK_FLASH_MIN_HOOK_SEC - 1e-9) return variant;
  return 'full_centered';
}

/**
 * Convierte la salida cruda de Gemini en un ReelPlan determinista:
 * datos verificados, Quality Gate, copy, línea de tiempo, dirección de arte y marca.
 * Todos los avisos se acumulan en `plan.warnings` (nunca se pierden).
 */
export function normalizePlan(raw: unknown, ctx: NormalizeContext): ReelPlan {
  const ai = parseAi(raw, ctx.mediaKind);
  const note = ctx.note ?? '';
  const warnings: string[] = [];

  const suspicious = suspiciousPhrases(note);
  if (suspicious.length > 0)
    warnings.push(`nota con frases sospechosas: ${suspicious.join(' | ')}`);

  const resolved = resolveFacts(ctx.facts, parseNoteFacts(note), ai.property);
  warnings.push(...resolved.warnings);
  const facts = resolved.facts;
  const showPrice = ctx.brandKit.showPrice && hasValidPrice(facts.price);
  const visualStyle = ctx.forcedStyle ?? ai.visualStyle;
  const style = STYLES[visualStyle];

  const evidence = [
    note,
    ...ai.visualHighlights,
    ...ai.valueInventory.map((v) => v.item),
    ...ai.clips.map((c) => c.room),
  ].join(' \n ');
  const copyCtx: CopyContext = { facts, evidence, note };

  const cleanCopy = <C extends PlanClip>(clip: C, i: number): C => {
    const t = cleanLabel(clip.title, COPY_LIMITS.titleWords, copyCtx);
    const s = cleanLabel(clip.subtitle, COPY_LIMITS.subtitleWords, copyCtx);
    if (t.reason) warnings.push(`clip ${i} title eliminado: ${t.reason}`);
    if (s.reason) warnings.push(`clip ${i} subtitle eliminado: ${s.reason}`);
    return {
      ...clip,
      room: truncate(clip.room, 40),
      title: truncate(t.text, 60),
      subtitle: truncate(dedupeSubtitle(t.text, s.text), 40),
    };
  };

  let clips: PlanClip[];
  if (ctx.mediaKind === 'video') {
    const v = ai as AiVideoPlan;
    if (ctx.durationSec === undefined) throw new Error('durationSec es obligatorio para vídeo');
    const drafts = v.clips
      .filter((c) => {
        const reject = isRejectedServiceArea(c.room, c.importance === 'hero', note);
        if (reject) warnings.push(`Quality Gate: descartado clip de zona de servicio "${c.room}"`);
        return !reject;
      })
      .map((c, i) => cleanCopy({ kind: 'video' as const, ...c }, i));
    const inventory = v.valueInventory.filter((x) => !isRejectedServiceArea(x.item, x.hero, note));
    const out = sanitizeVideoClips(drafts, { durationSec: ctx.durationSec, style, inventory });
    warnings.push(...out.warnings);
    clips = out.clips;
  } else {
    const p = ai as AiPhotoPlan;
    if (ctx.photoCount === undefined) throw new Error('photoCount es obligatorio para fotos');
    const drafts = p.clips
      .filter((c) => {
        const reject = isRejectedServiceArea(c.room, c.importance === 'hero', note);
        if (reject) warnings.push(`Quality Gate: descartada foto de zona de servicio "${c.room}"`);
        return !reject;
      })
      .map((c, i) => cleanCopy({ kind: 'photo' as const, ...c }, i));
    const inventory = p.valueInventory.filter((x) => !isRejectedServiceArea(x.item, x.hero, note));
    const out = sanitizePhotoClips(drafts, { photoCount: ctx.photoCount, style, inventory });
    warnings.push(...out.warnings);
    clips = out.clips;
  }

  const art = applyArtDirection(clips, style);
  warnings.push(...art.warnings);

  const hook = cleanLabel(ai.hookTitle, COPY_LIMITS.hookWords, copyCtx);
  if (hook.reason) warnings.push(`hookTitle eliminado: ${hook.reason}`);
  const fallback = fallbackHeadline(facts);
  const hookTitle = hook.text || limitWords(fallback, COPY_LIMITS.hookWords) || COPY_DEFAULTS.hook;

  const headline = cleanLabel(ai.endCard.headline, 8, copyCtx);
  if (headline.reason) warnings.push(`endCard.headline eliminado: ${headline.reason}`);
  const aiCta = mentionsPrice(ai.endCard.cta, facts.price) ? '' : truncate(ai.endCard.cta, 40);

  const hookVariant = resolveHookVariant(ai.hookVariant, art.clips[0]);
  if (hookVariant !== ai.hookVariant) {
    warnings.push(
      `hookVariant quick_flash requiere un hook ≥ ${QUICK_FLASH_MIN_HOOK_SEC} s: se usa ${hookVariant}`,
    );
  }

  const plan: ReelPlan = {
    mediaKind: ctx.mediaKind,
    property: facts,
    visualStyle,
    hookVariant,
    hookTitle: truncate(hookTitle, 60),
    musicId: pickMusic(ai.musicId, visualStyle, ctx.availableMusicIds),
    showPrice,
    visualHighlights: ai.visualHighlights.slice(0, 8).map((h) => truncate(h, VISUAL_HIGHLIGHT_MAX)),
    clips: art.clips,
    endCard: {
      headline: truncate(headline.text || fallback || COPY_DEFAULTS.endCardHeadline, 60),
      detailsLine: buildDetailsLine(facts, showPrice),
      cta: ctx.brandKit.ctaText ?? (aiCta || COPY_DEFAULTS.cta),
    },
    warnings,
  };
  return reelPlanSchema.parse(plan);
}
