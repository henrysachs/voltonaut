/* oxlint-disable typescript/prefer-readonly-parameter-types -- Three's scene graph objects are mutable by contract; these helpers only read them. */
import type { World } from "@voltonaut/engine";
import * as THREE from "three";

import { DressingGroup } from "../dressing-group.js";
import { heightAt, type Heightfield } from "../heightfield.js";
import { regionDressings } from "../region-dressing.js";
import { renderWorldOf } from "../render-world.js";
import { carriedReport, type CarriedReport, type Placed } from "./carriedFit.js";
import { instancesOf, isDrawable, worldXz, worldY, type Instance } from "./instances.js";
import { roadBands, roadMisfit, type RoadBands } from "./roadBandGap.js";
import { planWorldLandscape } from "../world-landscape.js";

/**
 * A standing base may clear the drawn terrain by at most this much under any of its corners:
 * the 5 cm the road clearance gate allows (road-clearance.test.ts), invisible from the chase camera.
 */
export const FLOAT_TOLERANCE_M = 0.05;

/** What the invariant found in one world's dressing; every list must stay empty. */
export interface GroundReport extends CarriedReport {
  readonly standing: number;
  readonly unplaced: readonly string[];
  readonly lights: readonly string[];
  readonly floating: readonly string[];
  readonly swallowed: readonly string[];
  readonly wet: readonly string[];
  /** Road-footed corners off the shoulder band, or above it by more than the overlay tolerance. */
  readonly offRoad: readonly string[];
}

/** Every child of the dressing groups with the footing its group placed it with. */
function placedParts(group: DressingGroup, path: string): readonly Placed[] {
  return group.children.flatMap((child, index) => {
    const childPath = `${path}/${child.name || child.type}[${index}]`;

    if (child instanceof DressingGroup) return placedParts(child, childPath);

    return [{ part: child, footing: group.footingOf(child), path: childPath, block: path }];
  });
}

/** Standing instances: the roles of a prop footing repeat over its instances. */
function standingInstances(parts: readonly Placed[]): readonly Instance[] {
  return parts.flatMap(({ part, footing, path }) => {
    if (footing?.kind !== "prop" || !isDrawable(part)) return [];

    return instancesOf(part, path).filter(
      (_, index) => footing.roles[index % footing.roles.length] === "stands",
    );
  });
}

/** Drawn water surfaces, probed by one reused downward ray. */
interface WaterProbe {
  readonly surfaces: readonly THREE.Object3D[];
  readonly ray: THREE.Raycaster;
  readonly field: Heightfield;
}

/** Water depth above the terrain at a point, if any water is drawn there. */
function waterDepthAt(probe: WaterProbe, x: number, z: number): number | undefined {
  probe.ray.ray.origin.set(x, 1e5, z);

  const hit = probe.ray.intersectObjects([...probe.surfaces], false)[0];
  const groundM = heightAt(probe.field, x, z);

  return hit !== undefined && hit.point.y > groundM ? hit.point.y - groundM : undefined;
}

/** What one standing instance's base and body meet on the drawn terrain. */
interface Contact {
  /** Largest height of a base corner above the terrain under it. */
  readonly gapM: number;
  /** Terrain under the centre minus the instance's own vertical midpoint. */
  readonly buriedM: number;
  /** Water depth under a base corner or the centre, if any. */
  readonly wetM: number | undefined;
}

function contactOf({ matrix: m, local }: Instance, water: WaterProbe): Contact {
  const centreX = m[12] ?? 0;
  const centreZ = m[14] ?? 0;
  let gapM = Number.NEGATIVE_INFINITY;
  let wetM = waterDepthAt(water, centreX, centreZ);

  for (let offset = 0; offset < local.base.length; offset += 3) {
    const [x, z] = worldXz(m, local.base, offset);

    gapM = Math.max(gapM, worldY(m, local.base, offset) - heightAt(water.field, x, z));
    wetM ??= waterDepthAt(water, x, z);
  }

  let lowM = Number.POSITIVE_INFINITY;
  let highM = Number.NEGATIVE_INFINITY;

  for (let offset = 0; offset < local.all.length; offset += 3) {
    const y = worldY(m, local.all, offset);

    lowM = Math.min(lowM, y);
    highM = Math.max(highM, y);
  }

  return { gapM, buriedM: heightAt(water.field, centreX, centreZ) - (lowM + highM) / 2, wetM };
}

function lightsOf(groups: readonly DressingGroup[]): readonly string[] {
  const lights: string[] = [];

  for (const group of groups) {
    group.traverse((object) => {
      if (object instanceof THREE.Light) lights.push(`${group.name}/${object.type}`);
    });
  }

  return lights;
}

/** First corner of each road instance that leaves the band or floats above it, with the reason. */
function offRoadOf(parts: readonly Placed[], roads: RoadBands): readonly string[] {
  return parts.flatMap(({ part, footing, path }) => {
    if (footing?.kind !== "road" || !isDrawable(part)) return [];

    return instancesOf(part, path).flatMap(({ label, matrix, local }) => {
      const corners = Array.from({ length: local.all.length / 3 }, (_, index) => {
        const [x, z] = worldXz(matrix, local.all, index * 3);

        return [x, worldY(matrix, local.all, index * 3), z] as const;
      });

      const misfit = roadMisfit(corners, roads);

      return misfit === undefined ? [] : [`${label} ${misfit}`];
    });
  });
}

/**
 * The ground invariant of one dressing: every standing instance's base corners rest on the drawn
 * terrain within FLOAT_TOLERANCE_M, the terrain under its centre stays below its own midpoint, and
 * no base corner or centre stands in drawn water. Road overlays keep every corner on the drawn
 * shoulder band of one road in `roads`, never below it and at most ROAD_OVERLAY_TOLERANCE_M above it; only
 * water is exempt.
 */
export function groundReport(
  groups: readonly DressingGroup[],
  field: Heightfield,
  roads: RoadBands,
): GroundReport {
  const parts = groups.flatMap((group) => {
    group.updateMatrixWorld(true);

    return placedParts(group, group.name);
  });

  const water: WaterProbe = {
    surfaces: parts.flatMap(({ part, footing }) => (footing?.kind === "water" ? [part] : [])),
    ray: new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0)),
    field,
  };

  const standing = standingInstances(parts);
  const contacts = standing.map((instance) => ({ instance, ...contactOf(instance, water) }));

  return {
    standing: standing.length,
    unplaced: parts.flatMap(({ footing, path }) => (footing === undefined ? [path] : [])),
    lights: lightsOf(groups),
    floating: contacts.flatMap(({ instance, gapM }) =>
      gapM > FLOAT_TOLERANCE_M ? [`${instance.label} +${gapM.toFixed(3)} m`] : [],
    ),
    swallowed: contacts.flatMap(({ instance, buriedM }) => (buriedM > 0 ? [instance.label] : [])),
    wet: contacts.flatMap(({ instance, wetM }) =>
      wetM === undefined ? [] : [`${instance.label} ${wetM.toFixed(2)} m deep`],
    ),
    offRoad: offRoadOf(parts, roads),
    ...carriedReport(parts),
  };
}

/** A world's dressing exactly as the landscape system builds it, with the raster it draws. */
export interface WorldDressing {
  readonly groups: readonly DressingGroup[];
  readonly terrain: Heightfield;
  /** The drawn shoulder band of every road in the world. */
  readonly roads: RoadBands;
}

export function worldDressing(world: World): WorldDressing {
  const view = renderWorldOf(world);
  const { landscape } = planWorldLandscape(view);

  return {
    groups: regionDressings(view, landscape.plans).map((dressing) => dressing.group),
    terrain: landscape.terrain,
    roads: roadBands(view.roads),
  };
}
