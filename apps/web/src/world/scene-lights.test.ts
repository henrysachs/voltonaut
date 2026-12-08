/* oxlint-disable typescript/prefer-readonly-parameter-types -- Three's scene graph and systems are mutable; the stray system builds into it. */
import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";

import { worldAtmosphere } from "./biome-atmosphere.js";
import { resolveRenderWorld } from "./render-world.js";
import type { RenderSystem } from "./scheduler.js";
import { createEnvironmentSystem } from "./environmentSystem.js";
import { lightKey, rideSystems, sceneLights } from "./testdata/rideScene.js";

/** Sun, sky and the world's biome atmosphere: the only lights a ride scene may hold. */
function atmosphereLights(routeId: string): readonly string[] {
  const biome = worldAtmosphere(resolveRenderWorld(routeId)).map((light) => lightKey(light));

  return [...sceneLights(routeId, () => [createEnvironmentSystem()]), ...biome].toSorted();
}

// One scene build per world, like dressing-ground.test.ts: the tour's landscape takes seconds.
describe.each(["voltonaut-tour", "night-city"])("the %s ride scene", (routeId) => {
  let lights: readonly string[] = [];

  beforeAll(() => {
    lights = sceneLights(routeId, rideSystems(routeId));
  });

  it("is lit only by sun, sky and biome atmosphere (#197)", () => {
    expect(lights).toEqual(atmosphereLights(routeId));
  });
});

it("counts the atmosphere it allows: sun, sky and the night city's blue glow", () => {
  expect(atmosphereLights("night-city")).toEqual([
    "AmbientLight #35405e",
    "DirectionalLight #ffefd7",
    "HemisphereLight #d5f2ff",
  ]);
});

/** A system that adds a red point light to its scene in `init` or on its first frame. */
function strayLight(when: "init" | "update"): RenderSystem {
  let scene: THREE.Scene | undefined;

  return {
    id: `stray-light-${when}`,
    order: 99,
    init(context) {
      scene = context.scene;

      if (when === "init") scene.add(new THREE.PointLight(0xff0000, 3));
    },
    update() {
      if (when === "update") scene?.add(new THREE.PointLight(0xff0000, 3));
    },
    setQuality() {},
    dispose() {},
  };
}

// The night city builds in a fraction of the tour's time; the light walk is the same for both.
it.each(["init", "update"] as const)("would find a light another system adds on %s", (when) => {
  expect(sceneLights("night-city", rideSystems("night-city", [strayLight(when)]))).toContain(
    "PointLight #ff0000",
  );
});
/* oxlint-enable typescript/prefer-readonly-parameter-types */
