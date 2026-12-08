import { expect, it } from "vitest";

import { parseRenderQuality } from "./renderQuality.js";

it.each([
  ["low", "low"],
  ["medium", "medium"],
  ["high", "high"],
  ["ultra", "medium"],
  ["LOW", "medium"],
  ["", "medium"],
  [null, "medium"],
] as const)("reads quality=%j as %s", (value, quality) => {
  expect(parseRenderQuality(value)).toBe(quality);
});
