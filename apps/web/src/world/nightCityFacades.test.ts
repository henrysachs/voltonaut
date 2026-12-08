import { NIGHT_CITY, createRoute } from "@voltonaut/engine";
import * as THREE from "three";
import { expect, it } from "vitest";

import { seededRandom } from "./biomeSceneryShared.js";
import { createLandscapePlan } from "./landscape-plan.js";
import { planBuildings } from "./nightCityBuildings.js";
import {
  FACADE_HASH,
  FACADE_SHADER_MARKER,
  WINDOW_CELLS_PER_SIDE,
  withFacadeOffset,
} from "./nightCityTowers.js";

/** GLSL fract: x − floor(x), also for negative x. */
function fract(value: number): number {
  return value - Math.floor(value);
}

/** A tower's facade start cell as the injected vertex shader computes it from its position. */
function facadeCell(x: number, z: number): string {
  const cellX = Math.floor(
    fract(Math.sin(x * FACADE_HASH.x) * FACADE_HASH.scale) * WINDOW_CELLS_PER_SIDE,
  );

  const cellZ = Math.floor(
    fract(Math.sin(z * FACADE_HASH.z) * FACADE_HASH.scale) * WINDOW_CELLS_PER_SIDE,
  );

  return `${cellX}:${cellZ}`;
}

const route = createRoute(NIGHT_CITY);
const plan = createLandscapePlan(route, [route], 42, false);
const { buildings } = planBuildings(plan, seededRandom(151));

it("injects the per-tower facade offset into three's own standard vertex shader (#197)", () => {
  const standard = THREE.ShaderLib.standard.vertexShader;

  // The offset is added after three's uv chunk has set the emissive map UV it shifts.
  expect(THREE.ShaderChunk.uv_vertex).toContain("vEmissiveMapUv");
  expect(standard).toContain("#include <uv_vertex>");
  const patched = withFacadeOffset(standard);

  expect(patched).toContain(FACADE_SHADER_MARKER);
  // The offset itself, with the hash the distribution test below relies on.
  expect(patched).toContain(
    `vEmissiveMapUv += floor(fract(sin(towerSeed * vec2(${FACADE_HASH.x}, ${FACADE_HASH.z})) * ${FACADE_HASH.scale}) * ${WINDOW_CELLS_PER_SIDE}.0)`,
  );
});

it("starts the night city towers at many different facade cells (#197)", () => {
  const cells = new Set(buildings.map(({ position }) => facadeCell(position.x, position.z)));

  expect(buildings.length).toBeGreaterThan(600);
  expect(cells.size).toBeGreaterThan(WINDOW_CELLS_PER_SIDE * 4);
});
