/* oxlint-disable typescript/prefer-readonly-parameter-types -- Three's scene graph objects are mutable by contract; these helpers only read them. */
import * as THREE from "three";

import type { Drawable } from "../dressing-group.js";

/** One instance of a placed drawable as the renderer draws it. */
export interface Instance {
  readonly label: string;
  /** Column-major world matrix, as Three stores it. */
  readonly matrix: readonly number[];
  readonly local: LocalGeometry;
}

/** A geometry's vertices once: all of them and the corners of its base, as flat x, y, z runs. */
export interface LocalGeometry {
  readonly all: Float32Array;
  readonly base: Float32Array;
}

const localCache = new WeakMap<THREE.BufferGeometry, LocalGeometry>();

/** The base is every vertex at the lowest local height; computed once per shared geometry. */
export function localGeometry(geometry: THREE.BufferGeometry): LocalGeometry {
  const known = localCache.get(geometry);

  if (known !== undefined) return known;

  const position = geometry.getAttribute("position");
  const all = new Float32Array(position.count * 3);
  let lowestY = Number.POSITIVE_INFINITY;

  for (let index = 0; index < position.count; index += 1) {
    all.set([position.getX(index), position.getY(index), position.getZ(index)], index * 3);
    lowestY = Math.min(lowestY, position.getY(index));
  }

  const base: number[] = [];

  for (let offset = 0; offset < all.length; offset += 3) {
    if ((all[offset + 1] ?? 0) <= lowestY + 1e-6) base.push(...all.subarray(offset, offset + 3));
  }

  const found = { all, base: Float32Array.from(base) };

  localCache.set(geometry, found);

  return found;
}

export function instancesOf(part: Drawable, path: string): readonly Instance[] {
  const local = localGeometry(part.geometry);

  if (part instanceof THREE.InstancedMesh) {
    const matrix = new THREE.Matrix4();

    return Array.from({ length: part.count }, (_, index) => {
      part.getMatrixAt(index, matrix);

      return {
        label: `${path}#${index}`,
        matrix: [...matrix.premultiply(part.matrixWorld).elements],
        local,
      };
    });
  }

  return [{ label: path, matrix: [...part.matrixWorld.elements], local }];
}

export function isDrawable(part: THREE.Object3D): part is Drawable {
  return (
    part instanceof THREE.Mesh || part instanceof THREE.Points || part instanceof THREE.LineSegments
  );
}

/** World y of the local point at `offset`, from the column-major matrix m. */
export function worldY(m: readonly number[], points: Float32Array, offset: number): number {
  const x = points[offset] ?? 0;
  const y = points[offset + 1] ?? 0;
  const z = points[offset + 2] ?? 0;

  return (m[1] ?? 0) * x + (m[5] ?? 0) * y + (m[9] ?? 0) * z + (m[13] ?? 0);
}

export function worldXz(
  m: readonly number[],
  points: Float32Array,
  offset: number,
): readonly [number, number] {
  const x = points[offset] ?? 0;
  const y = points[offset + 1] ?? 0;
  const z = points[offset + 2] ?? 0;

  return [
    (m[0] ?? 0) * x + (m[4] ?? 0) * y + (m[8] ?? 0) * z + (m[12] ?? 0),
    (m[2] ?? 0) * x + (m[6] ?? 0) * y + (m[10] ?? 0) * z + (m[14] ?? 0),
  ];
}
/* oxlint-enable typescript/prefer-readonly-parameter-types */
