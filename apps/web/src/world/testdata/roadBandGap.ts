import { itemsNear } from "../cell-grid.js";
import { barycentric, planeHeight, type BandIndex } from "../road-band.js";
import { ROAD_LIFT_M } from "../road-plan.js";

/**
 * A road overlay (lamp light) may lie this far above the drawn shoulder band: the asphalt lift
 * plus the 2 cm the lamp light adds against z-fighting, and 1 cm for float32 vertices (#197).
 */
export const ROAD_OVERLAY_TOLERANCE_M = ROAD_LIFT_M + 0.03;

/**
 * Overlay edges are built on the band edge itself; float32 vertices land up to a millimetre off
 * it. A corner within this distance of the band counts as on it.
 */
const BAND_EDGE_TOLERANCE_M = 0.01;

/**
 * Gap of a point above the band surface under it. Where bands of several roads overlap (a
 * junction), the surface nearest the point's height counts: an overlay follows its own road.
 * Undefined off the band.
 */
function bandGapAt(roads: BandIndex, x: number, z: number, y: number): number | undefined {
  let gapM: number | undefined;

  for (const item of itemsNear(roads.grid, x, z, 0)) {
    const triangle = roads.triangles[item];

    if (triangle !== undefined && barycentric(triangle, { x, z }).every((w) => w >= -1e-9)) {
      const candidateM = y - planeHeight(triangle, { x, z });

      if (gapM === undefined || Math.abs(candidateM) < Math.abs(gapM)) gapM = candidateM;
    }
  }

  return gapM;
}

/**
 * Smallest gap at the point or a neighbour within the edge tolerance. Overlay corners sit on band
 * corners, and float32 can push them just outside their own road's triangle while still inside a
 * crossing road's band, so the neighbours always count.
 */
export function bandGapNear(roads: BandIndex, x: number, z: number, y: number): number | undefined {
  const e = BAND_EDGE_TOLERANCE_M;

  let best: number | undefined;

  for (const [dx, dz] of [
    [0, 0],
    [e, 0],
    [-e, 0],
    [0, e],
    [0, -e],
  ] as const) {
    const gapM = bandGapAt(roads, x + dx, z + dz, y);

    if (gapM !== undefined && (best === undefined || Math.abs(gapM) < Math.abs(best))) best = gapM;
  }

  return best;
}
