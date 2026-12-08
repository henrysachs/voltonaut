/* oxlint-disable typescript/prefer-readonly-parameter-types -- Three's scene graph objects are mutable by contract; these probes build and read them. */
import { createRoute, TEST_LOOP, WORLDS, type EngineRoute } from "@voltonaut/engine";
import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";

import { DressingGroup, ROAD, STANDS, WATER } from "./dressing-group.js";
import { heightAt } from "./heightfield.js";
import { createLandscapePlan } from "./landscape-plan.js";
import { createLake } from "./lake.js";
import { ROAD_LIFT_M } from "./road-plan.js";
import { roadBands } from "./testdata/roadBandGap.js";
import {
  FLOAT_TOLERANCE_M,
  groundReport,
  worldDressing,
  type GroundReport,
  type WorldDressing,
} from "./testdata/groundReport.js";

/** Count and first offenders: a full list of thousands would drown the failure message. */
interface Offenders {
  readonly count: number;
  readonly first: readonly string[];
}

function offenders(found: readonly string[]): Offenders {
  return { count: found.length, first: found.slice(0, 5) };
}

const none: Offenders = { count: 0, first: [] };

describe.each(WORLDS.map((world) => [world.id, world] as const))(
  "dressing of world %s on its drawn terrain",
  (_id, world) => {
    // One build and one report per world; each check below only reads them.
    let dressing: WorldDressing | undefined;
    let measured: GroundReport | undefined;

    beforeAll(() => {
      dressing = worldDressing(world);
    });

    function report(): GroundReport {
      if (dressing === undefined) throw new Error(`${world.id} dressing was not built`);

      measured ??= groundReport(dressing.groups, dressing.terrain, dressing.roads);

      return measured;
    }

    it("measures standing parts on the drawn terrain", () => {
      expect(report().standing).toBeGreaterThan(0);
    });

    it("places every drawable with a footing", () => {
      expect(report().unplaced).toEqual([]);
    });

    it("brings no light", () => {
      expect(report().lights).toEqual([]);
    });

    it(`rests every standing base on the terrain within ${FLOAT_TOLERANCE_M} m`, () => {
      expect(offenders(report().floating)).toEqual(none);
    });

    it("buries no standing part past its own midpoint", () => {
      expect(offenders(report().swallowed)).toEqual(none);
    });

    it("stands nothing in a lake or the sea", () => {
      expect(offenders(report().wet)).toEqual(none);
    });

    it("keeps every road overlay on the drawn road band (#197)", () => {
      expect(offenders(report().offRoad)).toEqual(none);
    });

    it("carries every carried part on a standing part of its own block (#197)", () => {
      expect([...report().standingByBlock].filter(([, standing]) => standing === 0)).toEqual([]);
      expect(offenders(report().unsupported)).toEqual(none);
    });
  },
);

const probePlan = createLandscapePlan(createRoute(TEST_LOOP));
const probeGround = TEST_LOOP.centerline[0] ?? { x: 0, z: 0 };
const probeRoads = roadBands([probePlan.route]);

/** A 2 m post whose base sits `liftM` above the drawn terrain at (x, z). */
function post(liftM: number, x = probeGround.x, z = probeGround.z): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2, 0.2));

  mesh.position.set(x, heightAt(probePlan.terrain, x, z) + 1 + liftM, z);

  return mesh;
}

/** One standing post beside the test loop lake, as the invariant reports it. */
function postReport(mesh: THREE.Mesh): GroundReport {
  const group = new DressingGroup();

  group.place(STANDS, mesh);
  group.add(createLake(probePlan));

  return groundReport([group], probePlan.terrain, probeRoads);
}

describe("the ground invariant itself", () => {
  it("accepts a post on the ground and flags one 6 cm above it", () => {
    expect(postReport(post(0)).floating).toEqual([]);
    expect(postReport(post(0.06)).floating).toHaveLength(1);
  });

  it("flags a post buried past its midpoint", () => {
    expect(postReport(post(-1.1)).swallowed).toHaveLength(1);
  });

  it("flags a post in the lake and none on the dry start straight", () => {
    const { center, waterYM } = probePlan.lake;

    expect(waterYM).toBeGreaterThan(heightAt(probePlan.terrain, center.x, center.z));
    expect(heightAt(probePlan.terrain, probeGround.x, probeGround.z)).toBeGreaterThan(waterYM);
    expect(postReport(post(0, center.x, center.z)).wet).toHaveLength(1);
    expect(postReport(post(0)).wet).toEqual([]);
  });

  it("exempts water and reports what bypassed its footing, lights included", () => {
    const group = new DressingGroup();

    group.place(WATER, post(5));
    THREE.Group.prototype.add.call(group, new THREE.Mesh(), new THREE.AmbientLight());

    const report = groundReport([group], probePlan.terrain, probeRoads);

    expect(report.floating).toEqual([]);
    expect(report.unplaced).toEqual(["/Mesh[1]", "/AmbientLight[2]"]);
    expect(report.lights).toEqual(["/AmbientLight"]);
  });
});

/** A flat 1 m road overlay `liftM` above the asphalt, `lateralM` off the start of the test loop. */
function overlay(liftM: number, lateralM = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
  const road = probePlan.route.worldPos(0);
  const heading = probePlan.route.headingRad(0);

  mesh.position.set(
    road.x - Math.sin(heading) * lateralM,
    road.y + ROAD_LIFT_M + liftM,
    road.z + Math.cos(heading) * lateralM,
  );

  return mesh;
}

function overlayReport(mesh: THREE.Mesh, roads = probeRoads): readonly string[] {
  const group = new DressingGroup();

  group.place(ROAD, mesh);

  return groundReport([group], probePlan.terrain, roads).offRoad;
}

/** The test loop and a copy of it 5 m higher: two road levels over the same ground. */
const upperRoad: EngineRoute = createRoute({
  ...TEST_LOOP,
  id: "upper-test-loop",
  profileSamples: TEST_LOOP.profileSamples.map(({ distanceM, elevationM }) => ({
    distanceM,
    elevationM: elevationM + 5,
  })),
});

const stackedRoads = roadBands([probePlan.route, upperRoad]);

describe("the road footing check (#197)", () => {
  it("accepts an overlay just above the asphalt", () => {
    expect(overlayReport(overlay(0.02))).toEqual([]);
  });

  it("flags a road box beside the road or high above it", () => {
    expect(overlayReport(overlay(0, 12))).toEqual(["/Mesh[0] off the road band"]);
    expect(overlayReport(overlay(50))).toHaveLength(1);
    expect(overlayReport(overlay(0.1))).toHaveLength(1);
  });

  it("flags a road box below the road", () => {
    expect(overlayReport(overlay(-0.5))).toHaveLength(1);
    expect(overlayReport(overlay(-50))).toHaveLength(1);
  });

  it("holds an overlay to its own level where two roads are stacked", () => {
    expect(overlayReport(overlay(0.02), stackedRoads)).toEqual([]);
    expect(overlayReport(overlay(5.02), stackedRoads)).toEqual([]);
    expect(overlayReport(overlay(3), stackedRoads)).toHaveLength(1);
    expect(overlayReport(overlay(2), stackedRoads)).toHaveLength(1);
  });

  it("flags a part reaching from one stacked road up to the other", () => {
    const tower = new THREE.Mesh(new THREE.BoxGeometry(1, 5, 1));
    const road = probePlan.route.worldPos(0);

    // Bottom 2 cm over the lower asphalt, top 2 cm over the upper one.
    tower.position.set(road.x, road.y + ROAD_LIFT_M + 0.02 + 2.5, road.z);

    expect(overlayReport(tower, stackedRoads)).toHaveLength(1);
  });
});
/* oxlint-enable typescript/prefer-readonly-parameter-types */
