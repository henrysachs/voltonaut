/* oxlint-disable typescript/prefer-readonly-parameter-types -- Three's scene graph and systems are mutable; these helpers build and read them. */
import * as THREE from "three";

import { createRider } from "../../avatar/rider.js";
import { createRideCamera } from "../camera.js";
import { createEnvironmentSystem } from "../environmentSystem.js";
import { createLandscapeSystem } from "../landscape.js";
import { resolveRenderWorld } from "../render-world.js";
import { createRoadSystem } from "../road.js";
import { resolveRenderRoute } from "../scene-core.js";
import { createScheduler, type RenderSystem } from "../scheduler.js";

type RenderRoute = ReturnType<typeof resolveRenderRoute>;

/** A light as `type #colour intensity`, comparable across separately built scenes. */
export function lightKey(light: THREE.Light): string {
  return `${light.type} #${light.color.getHexString()} ${light.intensity}`;
}

/**
 * The systems of a ride scene exactly as scene-core.ts assembles them, without a renderer, plus
 * `extra` systems for self-tests.
 */
export function rideSystems(
  routeId: string,
  extra: readonly RenderSystem[] = [],
): (route: RenderRoute) => readonly RenderSystem[] {
  return (route) => {
    const world = resolveRenderWorld(routeId);

    return [
      createEnvironmentSystem(),
      createLandscapeSystem(world),
      createRoadSystem(world.sideRoads(route.id)),
      createRider(2.105).system,
      createRideCamera(new THREE.PerspectiveCamera()).system,
      ...extra,
    ];
  };
}

/** Every light in a scene built from `systems` on the route `routeId`, sorted. */
export function sceneLights(
  routeId: string,
  systems: (route: RenderRoute) => readonly RenderSystem[],
): readonly string[] {
  const scene = new THREE.Scene();
  const route = resolveRenderRoute(routeId);
  const scheduler = createScheduler([...systems(route)], { scene, route });
  const lights: string[] = [];

  scene.traverse((object) => {
    if (object instanceof THREE.Light) lights.push(lightKey(object));
  });
  scheduler.dispose();

  return lights.toSorted();
}

/** Sun and sky of the environment system alone. */
export function environmentLights(routeId: string): readonly string[] {
  return sceneLights(routeId, () => [createEnvironmentSystem()]);
}
/* oxlint-enable typescript/prefer-readonly-parameter-types */
