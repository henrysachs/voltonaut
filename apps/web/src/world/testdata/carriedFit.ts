/* oxlint-disable typescript/prefer-readonly-parameter-types -- Three's scene graph objects are mutable by contract; these helpers only read them. */
import type * as THREE from "three";

import type { Footing, PartRole } from "../dressing-group.js";
import { instancesOf, isDrawable, worldXz, worldY, type Instance } from "./instances.js";

/** A child of a dressing group with its footing and the group (building block) that placed it. */
export interface Placed {
  readonly part: THREE.Object3D;
  readonly footing: Footing | undefined;
  readonly path: string;
  /** Path of the dressing group whose `place` call took the part. */
  readonly block: string;
}

/** What #197 asks of carried parts; `unsupported` must stay empty, every count above zero. */
export interface CarriedReport {
  /** Standing instances per building block that places any prop part. */
  readonly standingByBlock: ReadonlyMap<string, number>;
  /** Carried instances that touch no standing part of their prop, directly or through carried ones. */
  readonly unsupported: readonly string[];
}

/** A world-space bounding box. */
interface Box {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

/**
 * Parts touch when their boxes meet within this gap: the 5 cm a standing base may float
 * (groundReport.ts FLOAT_TOLERANCE_M), so a carried part may not hover further above its carrier.
 */
const TOUCH_TOLERANCE_M = 0.05;

const EMPTY: Box = {
  min: [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY],
  max: [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY],
};

function union(a: Box, b: Box): Box {
  return {
    min: [Math.min(a.min[0], b.min[0]), Math.min(a.min[1], b.min[1]), Math.min(a.min[2], b.min[2])],
    max: [Math.max(a.max[0], b.max[0]), Math.max(a.max[1], b.max[1]), Math.max(a.max[2], b.max[2])],
  };
}

function boxOf({ matrix, local }: Instance): Box {
  let box = EMPTY;

  for (let offset = 0; offset < local.all.length; offset += 3) {
    const [x, z] = worldXz(matrix, local.all, offset);
    const point = [x, worldY(matrix, local.all, offset), z] as const;

    box = union(box, { min: point, max: point });
  }

  return box;
}

function touches(a: Box, b: Box): boolean {
  return [0, 1, 2].every(
    (axis) =>
      (a.min[axis] ?? 0) <= (b.max[axis] ?? 0) + TOUCH_TOLERANCE_M &&
      (b.min[axis] ?? 0) <= (a.max[axis] ?? 0) + TOUCH_TOLERANCE_M,
  );
}

/** Coarse XZ cells, so a carried part meets only the supports near it. */
const CELL_M = 16;

function cellKeys(box: Box): readonly string[] {
  const keys: string[] = [];

  for (let i = Math.floor(box.min[0] / CELL_M); i <= Math.floor(box.max[0] / CELL_M); i += 1) {
    for (let k = Math.floor(box.min[2] / CELL_M); k <= Math.floor(box.max[2] / CELL_M); k += 1) {
      keys.push(`${i}:${k}`);
    }
  }

  return keys;
}

/** A carried instance and the supports it may rest on: its own prop's, or its block's. */
interface Carried {
  readonly label: string;
  readonly box: Box;
  /** Standing boxes of its own prop (a billboard cycle); undefined for a carried-only part. */
  readonly own: readonly Box[] | undefined;
}

interface PartProps {
  readonly standing: readonly Box[];
  readonly carried: readonly Carried[];
}

/** The members of a part (or of one cycle of it) whose role in the repeating cycle is `role`. */
function ofRole(
  members: readonly Instance[],
  roles: readonly PartRole[],
  role: PartRole,
): readonly Instance[] {
  return members.filter((_, index) => roles[index % roles.length] === role);
}

/**
 * One placed part's instances by role. A multi-role footing is one prop per cycle of roles (a
 * billboard: frame, post, post), and its carried members rest on that cycle's standing ones.
 */
function propsOf(part: THREE.Object3D, roles: readonly PartRole[], path: string): PartProps {
  if (!isDrawable(part)) return { standing: [], carried: [] };

  const instances = instancesOf(part, path);

  const cycles = Array.from({ length: Math.ceil(instances.length / roles.length) }, (_, cycle) =>
    instances.slice(cycle * roles.length, (cycle + 1) * roles.length),
  );

  return {
    standing: ofRole(instances, roles, "stands").map((instance) => boxOf(instance)),
    carried: cycles.flatMap((members) => {
      const own = ofRole(members, roles, "stands").map((instance) => boxOf(instance));

      return ofRole(members, roles, "carried").map((instance) => ({
        label: instance.label,
        box: boxOf(instance),
        own: own.length > 0 ? own : undefined,
      }));
    }),
  };
}

/** Supports of a block, filed under every XZ cell they touch. */
class SupportGrid {
  private readonly cells = new Map<string, Box[]>();

  add(box: Box): void {
    for (const key of cellKeys(box)) {
      const cell = this.cells.get(key) ?? [];

      cell.push(box);
      this.cells.set(key, cell);
    }
  }

  carries(box: Box): boolean {
    return cellKeys(box).some((key) => (this.cells.get(key) ?? []).some((s) => touches(s, box)));
  }
}

/**
 * Carried instances of one block that touch no support. Supports start as the standing parts and
 * grow by every carried part resting on them, so a dino's head rests on its neck, the neck on the
 * body and the body on the legs. A crown beside or above its trunk touches nothing.
 */
function unsupportedIn({ standing, carried }: PartProps): readonly string[] {
  const grid = new SupportGrid();
  let pending = carried;

  for (const box of standing) grid.add(box);

  for (let rested = true; rested;) {
    const next = pending.filter(({ box, own }) =>
      own === undefined ? !grid.carries(box) : !own.some((s) => touches(s, box)),
    );

    rested = next.length < pending.length;

    for (const { box } of pending) if (!next.some((left) => left.box === box)) grid.add(box);

    pending = next;
  }

  return pending.map(({ label }) => label);
}

export function carriedReport(parts: readonly Placed[]): CarriedReport {
  const blocks = new Map<string, PartProps>();

  for (const { part, footing, path, block } of parts) {
    if (footing?.kind !== "prop") continue;

    const known = blocks.get(block) ?? { standing: [], carried: [] };
    const found = propsOf(part, footing.roles, path);

    blocks.set(block, {
      standing: [...known.standing, ...found.standing],
      carried: [...known.carried, ...found.carried],
    });
  }

  return {
    standingByBlock: new Map([...blocks].map(([block, props]) => [block, props.standing.length])),
    unsupported: [...blocks.values()].flatMap((props) => unsupportedIn(props)),
  };
}
/* oxlint-enable typescript/prefer-readonly-parameter-types */
