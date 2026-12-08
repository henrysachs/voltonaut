/* oxlint-disable typescript/prefer-readonly-parameter-types -- Three's scene graph and systems are mutable; the stray system builds into it. */
import * as THREE from "three";
import { expect, it } from "vitest";

import { worldAtmosphere } from "./biome-atmosphere.js";
import { resolveRenderWorld } from "./render-world.js";
import type { RenderSystem } from "./scheduler.js";
import { environmentLights, lightKey, rideSystems, sceneLights } from "./testdata/rideScene.js";

/** Sun, sky and the world's biome atmosphere: the only lights a ride scene may hold. */
function atmosphereLights(routeId: string): readonly string[] {
  const biome = worldAtmosphere(resolveRenderWorld(routeId)).map((light) => lightKey(light));

  return [...environmentLights(routeId), ...biome].toSorted();
}

it.each(["voltonaut-tour", "night-city"])(
  "lights the whole %s ride scene only with sun, sky and biome atmosphere (#197)",
  (routeId) => {
    expect(sceneLights(routeId, rideSystems(routeId))).toEqual(atmosphereLights(routeId));
  },
);

it("counts the atmosphere it allows: sun, sky and the night city's blue glow", () => {
  expect(atmosphereLights("night-city")).toEqual([
    "AmbientLight #35405e 1.1",
    "DirectionalLight #ffefd7 0",
    "HemisphereLight #d5f2ff 2",
  ]);
});

it("would find a light another system adds to the ride scene", () => {
  const stray: RenderSystem = {
    id: "stray-light",
    order: 99,
    init(context) {
      context.scene.add(new THREE.PointLight(0xff0000, 3));
    },
    update() {},
    setQuality() {},
    dispose() {},
  };

  expect(sceneLights("voltonaut-tour", rideSystems("voltonaut-tour", [stray]))).not.toEqual(
    atmosphereLights("voltonaut-tour"),
  );
});
/* oxlint-enable typescript/prefer-readonly-parameter-types */
