import type { ReelProps, StyleId } from '@reels/core';
import { BoldShowcase } from './templates/BoldShowcase.js';
import { EditorialLuxury } from './templates/EditorialLuxury.js';
import { UrbanDynamic } from './templates/UrbanDynamic.js';
import { WarmMinimal } from './templates/WarmMinimal.js';

/** Una plantilla real por estilo: nada se mapea a otro estilo. */
export const TEMPLATES: Record<StyleId, React.FC<ReelProps>> = {
  editorial_luxury: EditorialLuxury,
  urban_dynamic: UrbanDynamic,
  warm_minimal: WarmMinimal,
  bold_showcase: BoldShowcase,
};

export const Reel: React.FC<ReelProps> = (props) => {
  const Template = TEMPLATES[props.visualStyle];
  return <Template {...props} />;
};
