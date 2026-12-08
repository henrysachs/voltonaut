import { routeWorldPath, type RouteId } from "@voltonaut/engine";
import type { WorldPathReference } from "@voltonaut/shared";

import { mountRouteCatalog, updateRouteIdentity } from "./ui/routeCatalogPanel.js";
import type { EnvironmentSettings } from "./world/environment.js";
import { resolveRouteId, routeEnvironmentSettings, ROUTE_CATALOG } from "./world/routeCatalog.js";
import { parseRenderQuality, type RenderQuality } from "./world/renderQuality.js";

/** The route the URL selects, with the atmosphere the ride starts in (#75). */
export interface RouteSelection {
  readonly routeId: RouteId;
  /** World, revision and path the ride records (ADR-033 §7). */
  readonly worldPath: WorldPathReference;
  readonly environment: EnvironmentSettings;
  /** Render quality from `quality=low|medium|high`; Medium without one (#197). */
  readonly quality: RenderQuality;
  /** Header identity and the Strecke tab cards; runs once the ride views are mounted. */
  readonly mount: () => void;
}

export function selectRouteFromUrl(params: Readonly<URLSearchParams>): RouteSelection {
  const routeId = resolveRouteId(params.get("route"));

  return {
    routeId,
    worldPath: routeWorldPath(routeId),
    environment: routeEnvironmentSettings(params, routeId),
    quality: parseRenderQuality(params.get("quality")),
    mount() {
      updateRouteIdentity(routeId);
      mountRouteCatalog(ROUTE_CATALOG, routeId);
    },
  };
}
