import { expect, it } from "vitest";

import type { SimulationCommand } from "./controlCodec.js";
import { ControlTestRig, settle } from "./controlTestRig.js";

const COMMAND: SimulationCommand = {
  type: "simulation",
  gradePct: 4.5,
  windMps: 0,
  crr: 0.004,
  cwKgPerM: 0.51,
};

const STOPPED =
  "Stop vom Trainer bestätigt; keine Aussage über physischen Stillstand. Erneute Freigabe erfordert Neuverbindung.";

it("takes a target while acquiring control and sends it once active", async () => {
  const rig = new ControlTestRig();
  const release = rig.holdWrites();
  const enabling = rig.control.enable();

  await settle();
  rig.cadence(90);
  rig.control.forward({ paused: false, commands: [COMMAND] });
  expect(rig.control.view().target).toEqual(COMMAND);
  release();
  await enabling;
  await rig.advance(0.25);

  expect(rig.simGrades()).toEqual([0, 450]);
});

it("fails, asking for a reconnect, when disabled while acquiring", async () => {
  const rig = new ControlTestRig();
  const release = rig.holdWrites();
  const enabling = rig.control.enable();

  await settle();
  await rig.control.disable();
  release();
  await enabling;

  expect(rig.control.view().authority).toEqual({
    kind: "failed",
    reason: "Deaktiviert während ausstehendem Verfahren. Widerstand unbekannt; neu verbinden.",
    reconnectRequired: true,
  });
  expect(rig.writes.map(({ opcode }) => opcode)).toEqual([0]);
});

/** The authority as one word, with the acquiring step. */
function authorityStep(rig: Readonly<Pick<ControlTestRig, "control">>): string {
  const { authority } = rig.control.view();

  const step = authority.kind === "acquiring" ? `acquiring:${authority.step}` : authority.kind;

  return rig.control.view().available ? step : `${step} (unavailable)`;
}

/** Seconds between the last target write and the stop's neutral write after it. */
function neutralGapS(writes: readonly { readonly atS: number }[]): number {
  const [target, neutral] = writes.slice(-3, -1);

  if (target === undefined || neutral === undefined) throw new Error("expected two sim writes");

  return neutral.atS - target.atS;
}

it("stops through neutral and Stop, then stays inactive until a reconnect", async () => {
  const rig = new ControlTestRig();
  const kinds: string[] = [];

  await rig.control.enable();
  await rig.advance(0.25);
  rig.control.subscribe(() => {
    kinds.push(authorityStep(rig));
  });
  await rig.control.disable();

  expect(rig.writes.map(({ opcode }) => opcode)).toEqual([0, 7, 0x11, 0x11, 8]);
  expect(rig.control.view()).toMatchObject({
    authority: { kind: "inactive", reason: STOPPED },
    available: false,
    hardware: "stopAcknowledged",
  });
  expect(kinds[0]).toBe("acquiring:stopping");
  expect(kinds.at(-1)).toBe("inactive (unavailable)");

  rig.cadence(90);
  rig.control.forward({ paused: false, commands: [COMMAND] });
  await rig.control.enable();
  await rig.advance(1);
  expect(rig.writes).toHaveLength(5);
});

it("waits out the rest of the slot before the neutral stop command", async () => {
  const rig = new ControlTestRig();

  await rig.control.enable();
  await rig.advance(0.25);
  rig.cadence(90);
  rig.control.forward({ paused: false, commands: [COMMAND] });
  await settle();
  expect(rig.writes).toHaveLength(4);

  // Ticks inside the slot must not release the stop's neutral command early.
  await rig.advance(0.1);
  const disabling = rig.control.disable();

  await settle();
  await rig.advance(0.1);
  // Disabling ends the target at once; a new one is not taken while stopping.
  rig.control.forward({ paused: false, commands: [{ ...COMMAND, gradePct: 6 }] });
  await settle();
  expect(rig.writes).toHaveLength(4);
  expect(rig.control.view().target).toBeUndefined();
  // 0.35 + 0.1 + 0.06 lands past the slot end at 0.5 despite float sums.
  await rig.advance(0.06);
  await disabling;

  expect(rig.simGrades()).toEqual([0, 450, 0]);
  expect(neutralGapS(rig.writes)).toBeGreaterThanOrEqual(0.25 - 1e-9);
  expect(rig.writes.at(-1)?.opcode).toBe(8);
});

it("leaves a session that was never enabled inactive when disabled", async () => {
  const rig = new ControlTestRig();
  const before = rig.control.view().authority;

  await rig.control.disable();

  expect(rig.control.view().authority).toEqual(before);
  expect(rig.writes).toEqual([]);
});

it("leaves a failed session failed when disabled", async () => {
  const rig = new ControlTestRig(2);

  await rig.control.enable();
  const before = rig.control.view().authority;

  await rig.control.disable();

  expect(rig.control.view().authority).toEqual(before);
  expect(before.kind).toBe("failed");
});
