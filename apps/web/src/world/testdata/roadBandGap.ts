import { itemsNear } from "../cell-grid.js";
import { barycentric, planeHeight, type BandIndex } from "../road-band.js";
import { ROAD_LIFT_M } from "../road-plan.js";

/**
 * A road overlay (lamp light) may lie this far above the drawn shoulder band: the asphalt lift
 * plus the 2 cm the lamp light adds against z-fighting, and 1 cm for float32 vertices (#197).
 */
export const ROAD_OVERLAY_TOLERANCE_M = ROAD_LIFT_M + 0.03;

/**
 * A road overlay may not sink below the drawn band at all: under the asphalt it is hidden, and
 * at a grade separation a part hovering between two roads would otherwise pass against the upper
 * one with a negative gap.
 */
export const ROAD_OVERLAY_FLOOR_M = 0;

/**
 * Overlay edges are built on the band edge itself; float32 vertices land up to a millimetre off
 * it. A corner within this distance of the band counts as on it.
 */
const BAND_EDGE_TOLERANCE_M = 0.01;

/** Gaps of a point above every band surface under it; several where bands of roads overlap. */
function bandGapsAt(roads: BandIndex, x: number, z: number, y: number): readonly number[] {
  return itemsNear(roads.grid, x, z, 0).flatMap((item) => {
    const triangle = roads.triangles[item];

    return triangle !== undefined && barycentric(triangle, { x, z }).every((w) => w >= -1e-9)
      ? [y - planeHeight(triangle, { x, z })]
      : [];
  });
}

/**
 * How a road overlay corner meets the band: `undefined` off the band, `0` when some band surface
 * under it, at the point or a neighbour within the edge tolerance, holds it between
 * ROAD_OVERLAY_FLOOR_M and ROAD_OVERLAY_TOLERANCE_M, otherwise the gap nearest that window.
 * Overlay corners sit on band corners, and float32 can push them just outside their own road's
 * triangle; at a junction the crossing road's surface lies under them too, so any fitting
 * surface counts, and a part between two stacked roads fits neither.
 */
export function bandMisfitNear(
  roads: BandIndex,
  x: number,
  z: number,
  y: number,
): number | undefined {
  const e = BAND_EDGE_TOLERANCE_M;

  const gaps = (
    [
      [0, 0],
      [e, 0],
      [-e, 0],
      [0, e],
      [0, -e],
    ] as const
  ).flatMap(([dx, dz]) => bandGapsAt(roads, x + dx, z + dz, y));

  if (gaps.length === 0) return undefined;

  if (gaps.some((gapM) => gapM >= ROAD_OVERLAY_FLOOR_M && gapM <= ROAD_OVERLAY_TOLERANCE_M))
    return 0;

  const misfit = (gapM: number): number =>
    gapM < ROAD_OVERLAY_FLOOR_M ? ROAD_OVERLAY_FLOOR_M - gapM : gapM - ROAD_OVERLAY_TOLERANCE_M;

  return gaps.reduce((best, gapM) => (misfit(gapM) < misfit(best) ? gapM : best));
}
