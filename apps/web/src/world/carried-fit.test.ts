/* oxlint-disable typescript/prefer-readonly-parameter-types -- Three's scene graph objects are mutable by contract; these probes build them. */
import { createRoute, TEST_LOOP } from "@voltonaut/engine";
import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { CARRIED, DressingGroup, STANDS, type Footing } from "./dressing-group.js";
import { createLandscapePlan } from "./landscape-plan.js";
import { groundReport, type GroundReport } from "./testdata/groundReport.js";
import { roadBands } from "./testdata/roadBandGap.js";

const plan = createLandscapePlan(createRoute(TEST_LOOP));
const roads = roadBands([plan.route]);

/** A box of the given size whose centre sits at (x, y, z). */
function box(size: readonly [number, number, number], x: number, y: number, z: number): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size));

  mesh.position.set(x, y, z);

  return mesh;
}

/** A 0.4 m trunk at the origin. */
const trunk = (): THREE.Mesh => box([0.4, 4, 0.4], 0, 2, 0);

/** A 3 m crown on top of a trunk `offsetM` along x from the origin. */
const crown = (offsetM = 0): THREE.Mesh => box([3, 2, 3], offsetM, 5, 0);

function report(...groups: DressingGroup[]): GroundReport {
  return groundReport(groups, plan.terrain, roads);
}

function block(name: string, ...placed: (readonly [Footing, THREE.Mesh])[]): DressingGroup {
  const group = new DressingGroup();

  group.name = name;

  for (const [footing, mesh] of placed) group.place(footing, mesh);

  return group;
}

describe("the carried footing check (#197)", () => {
  it("accepts a crown on its trunk", () => {
    expect(report(block("tree", [STANDS, trunk()], [CARRIED, crown()])).unsupported).toEqual([]);
  });

  it.each([5, -5])("flags a crown %s m beside its trunk", (offsetM) => {
    expect(report(block("tree", [STANDS, trunk()], [CARRIED, crown(offsetM)])).unsupported).toEqual(
      ["tree/Mesh[1]"],
    );
  });
});

describe("carried parts that rest on nothing (#197)", () => {
  it("flags a crown hanging at its trunk's foot", () => {
    const sunk = box([3, 2, 3], 0, -0.5, 0);

    expect(report(block("tree", [STANDS, trunk()], [CARRIED, sunk])).unsupported).toEqual([
      "tree/Mesh[1]",
    ]);
  });

  it("flags a crown reaching just past its trunk's bottom", () => {
    const low = box([3, 2, 3], 0, 0.9, 0);

    expect(report(block("tree", [STANDS, trunk()], [CARRIED, low])).unsupported).toEqual([
      "tree/Mesh[1]",
    ]);
  });

  it("finds a support across a grid cell edge within the touch tolerance", () => {
    // The trunk ends at x 15.98 m and the crown starts at 16.02 m, in the next 16 m cell.
    const edgeTrunk = box([0.4, 4, 0.4], 15.78, 2, 0);
    const edgeCrown = box([3, 2, 3], 17.52, 5, 0);

    expect(report(block("tree", [STANDS, edgeTrunk], [CARRIED, edgeCrown])).unsupported).toEqual(
      [],
    );
  });

  it("does not let a row of crowns carry each other away from their one trunk", () => {
    const row = new THREE.InstancedMesh(new THREE.BoxGeometry(3, 2, 3), undefined, 4);

    for (const index of [0, 1, 2, 3]) {
      row.setMatrixAt(index, new THREE.Matrix4().makeTranslation(index * 2.5, 5, 0));
    }

    expect(report(block("tree", [STANDS, trunk()], [CARRIED, row])).unsupported).toEqual([
      "tree/Mesh[1]#1",
      "tree/Mesh[1]#2",
      "tree/Mesh[1]#3",
    ]);
  });

  it("flags a crown hovering above its trunk", () => {
    const hovering = box([3, 2, 3], 0, 5.1, 0);

    expect(report(block("tree", [STANDS, trunk()], [CARRIED, hovering])).unsupported).toEqual([
      "tree/Mesh[1]",
    ]);
  });
});

describe("carried parts on carried parts (#197)", () => {
  it("rests a head on a neck on a body on the legs, and finds a head with no neck", () => {
    const legs = box([1, 2, 1], 0, 1, 0);
    const body = box([4, 1, 1], 0, 2.5, 0);
    const neck = box([1, 2, 1], 2.5, 3, 0);
    const head = (x: number): THREE.Mesh => box([1, 1, 1], x, 4.5, 0);

    expect(
      report(block("dino", [STANDS, legs], [CARRIED, head(3)], [CARRIED, neck], [CARRIED, body]))
        .unsupported,
    ).toEqual([]);
    expect(
      report(block("dino", [STANDS, legs], [CARRIED, body], [CARRIED, head(3)])).unsupported,
    ).toEqual(["dino/Mesh[2]"]);
  });

  it("counts standing parts per building block and finds one with none", () => {
    const { standingByBlock } = report(
      block("tree", [STANDS, trunk()], [STANDS, trunk()], [CARRIED, crown()]),
      block("crowns-only", [CARRIED, crown()]),
    );

    expect([...standingByBlock]).toEqual([
      ["tree", 2],
      ["crowns-only", 0],
    ]);
  });

  it("does not let another building block carry a part", () => {
    const outer = block("trunks", [STANDS, trunk()]);

    outer.add(block("crowns", [CARRIED, crown()]));

    expect(report(outer).unsupported).toEqual(["trunks/crowns[1]/Mesh[0]"]);
  });
});

/** A 0.2 m deep board part of the given width and height, centred at (x, y, 0). */
function at(x: number, y: number, sx: number, sy: number): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, 0),
    new THREE.Quaternion(),
    new THREE.Vector3(sx, sy, 0.2),
  );
}

/**
 * Billboards: one instanced part, each cycle a 5 m frame carried by two posts 4 m apart. A cycle
 * is [frame x, posts' middle x].
 */
function billboard(...cycles: (readonly [number, number])[]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    undefined,
    cycles.length * 3,
  );

  for (const [index, [frameM, postsM]] of cycles.entries()) {
    mesh.setMatrixAt(index * 3, at(frameM, 4, 5, 2));
    mesh.setMatrixAt(index * 3 + 1, at(postsM - 2, 1.5, 0.2, 3));
    mesh.setMatrixAt(index * 3 + 2, at(postsM + 2, 1.5, 0.2, 3));
  }

  return mesh;
}

describe("a prop of several roles (#197)", () => {
  const frameOnPosts: Footing = { kind: "prop", roles: ["carried", "stands", "stands"] };

  it("carries a frame between its posts and flags one off to the side", () => {
    const placed = (offsetM: number): GroundReport =>
      report(new DressingGroup().place(frameOnPosts, billboard([offsetM, 0])));

    expect(placed(0).unsupported).toEqual([]);
    expect(placed(0).standingByBlock).toEqual(new Map([["", 2]]));
    expect(placed(6).unsupported).toEqual(["/Mesh[0]#0"]);
  });

  it("lets a carried-only part rest on the posts of the same block", () => {
    const face = box([4.8, 1.8, 0.05], 0, 4, 0.15);
    const group = new DressingGroup().place(frameOnPosts, billboard([0, 0])).place(CARRIED, face);

    expect(report(group).unsupported).toEqual([]);
  });

  it("holds a frame to its own posts, not to the next billboard's", () => {
    // The first frame (x 3.5…8.5) touches the second billboard's left post at x = 8 only.
    const group = new DressingGroup().place(frameOnPosts, billboard([6, 0], [10, 10]));

    expect(report(group).unsupported).toEqual(["/Mesh[0]#0"]);
  });
});
/* oxlint-enable typescript/prefer-readonly-parameter-types */
