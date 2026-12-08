import type { QualityLevel } from "./scheduler.js";

/** Quality levels a rider can pick; Ultra stays an unused experiment (ADR-030). */
export type RenderQuality = Exclude<QualityLevel, "ultra">;

const RENDER_QUALITIES: readonly RenderQuality[] = ["low", "medium", "high"];

/**
 * The `quality` URL parameter: low, medium or high. Missing or unknown values keep Medium, the
 * level the scene ran at before it could be chosen (ADR-035, #197).
 */
export function parseRenderQuality(value: string | null): RenderQuality {
  return RENDER_QUALITIES.find((quality) => quality === value) ?? "medium";
}
