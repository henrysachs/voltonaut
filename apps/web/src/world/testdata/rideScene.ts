/* oxlint-disable typescript/prefer-readonly-parameter-types -- Three's scene graph and systems are mutable; these helpers build and read them. */
import { createEngine } from "@voltonaut/engine";
import { DEFAULT_RIDER_PROFILE } from "@voltonaut/shared";
import * as THREE from "three";

import { createRider } from "../../avatar/rider.js";
import { createRideCamera } from "../camera.js";
import { DEFAULT_ENVIRONMENT_SETTINGS, environmentAt } from "../environment.js";
import { resolveRenderWorld } from "../render-world.js";
import { resolveRenderRoute, rideSceneSystems } from "../scene-core.js";
import { createScheduler, type RenderSystem } from "../scheduler.js";

type RenderRoute = ReturnType<typeof resolveRenderRoute>;

/** 21:00, when night lights and bloom are on. */
const NIGHT_S = 21 * 60 * 60;

/** A light as `type #colour`; intensities follow the time of day, so they are left out. */
export function lightKey(light: THREE.Light): string {
  return `${light.type} #${light.color.getHexString()}`;
}

/**
 * The systems of a ride scene exactly as scene-core.ts assembles them (rideSceneSystems), with a
 * fresh rider and camera, plus `extra` systems for self-tests.
 */
export function rideSystems(
  routeId: string,
  extra: readonly RenderSystem[] = [],
): (route: RenderRoute) => readonly RenderSystem[] {
  return (route) => [
    ...rideSceneSystems(route, resolveRenderWorld(routeId), [
      createRider(2.105).system,
      createRideCamera(new THREE.PerspectiveCamera()).system,
    ]),
    ...extra,
  ];
}

/**
 * Every light in a scene built from `systems` on the route `routeId`, sorted, after the scene
 * core's quality setting and one frame at night: systems may add lights later than in `init`.
 */
export function sceneLights(
  routeId: string,
  systems: (route: RenderRoute) => readonly RenderSystem[],
): readonly string[] {
  const scene = new THREE.Scene();
  const route = resolveRenderRoute(routeId);
  const scheduler = createScheduler([...systems(route)], { scene, route });
  const ride = createEngine({ route, profile: DEFAULT_RIDER_PROFILE }).snapshot();
  const { seed, script } = DEFAULT_ENVIRONMENT_SETTINGS;
  const lights: string[] = [];

  scheduler.setQuality("medium");
  scheduler.update({ ride, dtS: 0.05, alpha: 1, env: environmentAt(seed, NIGHT_S, script) });
  scene.traverse((object) => {
    if (object instanceof THREE.Light) lights.push(lightKey(object));
  });
  scheduler.dispose();

  return lights.toSorted();
}
/* oxlint-enable typescript/prefer-readonly-parameter-types */
