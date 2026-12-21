import type { TokenUsage } from '@reels/core';
import type { BuiltPrompt } from '@reels/prompts';

export type AnalysisMedia =
  | { kind: 'video'; path: string; mimeType: string; durationSec: number }
  | { kind: 'photos'; photos: readonly { path: string; mimeType: string }[] };

export interface PlanRequest {
  media: AnalysisMedia;
  prompt: BuiltPrompt;
  signal?: AbortSignal;
}

export interface PlanResponse {
  /** JSON crudo del modelo (se guarda como plan_version `ai_raw`). */
  raw: unknown;
  model: string;
  /** Tokens consumidos (de `usageMetadata`), si el proveedor los informa. */
  usage?: TokenUsage;
}

/** Segunda pasada (`reviewPlan`): solo texto, salida delta acotada. */
export interface ReviewRequest {
  prompt: BuiltPrompt;
  signal?: AbortSignal;
}

/** Puerto de IA: el pipeline no conoce el SDK. */
export interface Planner {
  generate(req: PlanRequest): Promise<PlanResponse>;
  /** Crítica editorial ligera sobre el plan ya normalizado (opcional por proveedor). */
  review?(req: ReviewRequest): Promise<PlanResponse>;
}

export type AiErrorCode =
  'AI_FILE_FAILED' | 'AI_TIMEOUT' | 'AI_INVALID_JSON' | 'AI_REQUEST' | 'AI_EMPTY' | 'AI_TRUNCATED';

export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'AiError';
  }
}
